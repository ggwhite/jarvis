import type { RenderElement } from 'claude-code'

import { DESC_MIN, fitColumns, oneLine } from './desktopKit'
import type { Kit } from './desktopKit'
import { DT, GLASS } from './desktopTheme'
import { CONTEXT_ALERT, CONTEXT_WARN, DECOMMISSION_MS, beatsOf, fleetSections, fleetTotals, fmtAgo, fmtBig, wrapCells } from './fleet'
import { hourlyOf, idleHourMax, windowFoot } from './fleetCards'
import { RING_BIG, RING_SMALL } from './fleetChart'
import { t as tr } from './i18n'
import { CHANGE_ICON, COMMIT_ICON, TAB_ICON, forDesktop } from './icons'
import { MAIN_ACTOR, cellWidth, fmtUsd, shortModel } from './jarvis'
import { MAX_DIFF_ROWS, MAX_LISTED } from './changesView'
import type { ChangeEntry, ChangeGroup } from './changesView'
import { isFailed } from './gitDiff'
import type { DiffRow, Failed, NumstatRow } from './gitDiff'
import { commitRows, relTime } from './commitsView'
import type { CommitsCtx, RefLabel, RepoPage } from './commitsView'
import { graphWidth } from './commitGraph'
import { MAX_REMOTES } from './repoViews'
import type { BranchList, BranchRow, StashInfo, WorktreeRow } from './repoViews'
import { burnSvg, ringSvg, sparkSvg } from './svgArt'
import type { FleetSession, FleetStatus, JarvisPage } from '../types'

export { fitColumns } from './desktopKit'

// The native Desktop pages of the fleet and the changes: the fleet, one session, the changes,
// one file's diff, a repo's tree, a commit's and a stash's diff.
export const B_PAGES: readonly JarvisPage[] = ['fleet', 'fleetDetail', 'changes', 'changeDiff', 'commitTree', 'commitDiff', 'stashDiff']

// the tab a page lights: the session page the fleet's, the diff and tree pages the changes'
export const tabOfB = (page: JarvisPage): JarvisPage | undefined => (!B_PAGES.includes(page) ? undefined : page.startsWith('fleet') ? 'fleet' : 'changes')

const QUOTA_WINDOWS = [
  { key: 'fiveHour', label: '5H' },
  { key: 'sevenDay', label: '7D' },
] as const

const FLEET_STATUS: Record<FleetStatus, { icon: string; label: string; color: string; accent?: string }> = {
  blocked: { icon: '!', label: 'AWAITING ORDERS', color: DT.fail, accent: DT.fail },
  working: { icon: '▶', label: 'IN FLIGHT', color: DT.data, accent: DT.orangeEdge },
  idle: { icon: '◇', label: 'STANDBY', color: DT.textSub },
}

// a commit graph's lanes on dark glass, neighbours never alike
const LANE_DT: readonly string[] = [DT.data, DT.ok, DT.orange, DT.blue, DT.orangeBright, DT.textSub]
const laneDt = (lane: number): string => (lane < 0 ? DT.textFaint : (LANE_DT[lane % LANE_DT.length] ?? DT.textSub))

const REF_COLOR: Record<RefLabel['kind'], string> = { head: DT.data, branch: DT.ok, tag: DT.orangeBright, remote: DT.orange }

// a branch's mark by its kind, the mark's color and its name's
const BRANCH_LOOK: Record<BranchRow['kind'], { icon: string; color: string; name: string }> = {
  current: { icon: COMMIT_ICON.head, color: DT.data, name: DT.data },
  local: { icon: COMMIT_ICON.node, color: DT.ok, name: DT.text },
  remote: { icon: forDesktop(COMMIT_ICON.remote), color: DT.orange, name: DT.orange },
}

type NumberedRow = Extract<DiffRow, { kind: 'add' | 'del' | 'ctx' }>
const numbered = (r: DiffRow): r is NumberedRow => r.kind !== 'hunk' && r.kind !== 'note'

const DIFF_LOOK = {
  add: { sign: '+', color: DT.ok },
  del: { sign: '-', color: DT.fail },
  ctx: { sign: ' ', color: DT.text },
} as const

const END = { end: true } as const

export function drawPageB(kit: Kit): RenderElement {
  const { Box } = kit.ui
  const { view, ctx, cardInner, wide, words, say, sayStart, press, stack, across, wrapped, row, picture, pill, card, tile, head } = kit
  const now = view.now

  // ---- 共用 -------------------------------------------------------------

  // rows set close, no blank row between two
  const list = (rows: readonly RenderElement[]): RenderElement => stack(rows, {})
  // a card's title on the left in orange and words in their own colors on the right
  const headWith = (icon: string, title: string, right: RenderElement): RenderElement => {
    const left = (
      <Box flexShrink={1} overflow="hidden">
        {say(`${icon} ${title}`, DT.orange, true)}
      </Box>
    )
    return across([left, across([right], { gap: 1, flexShrink: 0 })], { justifyContent: 'space-between', gap: 1 })
  }
  const actions = (items: readonly RenderElement[]): RenderElement => wrapped(items, { alignItems: 'center' })
  // 返回 and the page's other presses
  const backRow = (back: () => void, items: readonly RenderElement[] = []): RenderElement => actions([pill('back', tr('common.back'), false, back), ...items])
  const refresh = (key: string, onPress: () => void): RenderElement => pill(key, tr('common.refresh'), false, onPress)
  const counts = (add: number, del: number, deleted = false): RenderElement[] => [...(deleted ? [] : [words(`+${add}`, DT.ok)]), words(`−${del}`, DT.fail)]
  const branchText = (name: string): string => `${forDesktop(COMMIT_ICON.branch)} ${name}`

  // what git answered as `draw` has it: a word while it works, its error when it failed
  const answered = <T,>(x: T | Failed | undefined, draw: (x: T) => RenderElement[], wait = tr('common.loading')): RenderElement[] =>
    x === undefined ? [say(wait)] : isFailed(x) ? [say(x.error)] : draw(x as T)

  // ---- 艦隊 -------------------------------------------------------------

  const fleet = ctx.fleet

  const ctxColor = (pct: number | undefined): string =>
    pct === undefined ? DT.textFaint : pct >= CONTEXT_ALERT ? DT.fail : pct >= CONTEXT_WARN ? DT.orangeBright : DT.data

  // what a session is at: its status, idle how long
  const badgeOf = (s: FleetSession): string => {
    if (s.status !== 'idle') return FLEET_STATUS[s.status].label
    if (s.lastAt === undefined) return 'IDLE --'
    const ms = now - s.lastAt
    return ms > DECOMMISSION_MS ? 'RETIRE' : `IDLE ${fmtAgo(ms)}`
  }

  const SELF_W = 4
  const SCOL = { spark: 10, meter: 10, pct: 4, today: 22 }

  // One session as a glass card: its status and title (the press that opens it), THIS for this
  // session, its badge; its last hour (today by the hour when idle), model, tool and run, its
  // context and today's use.
  const suitCard = (s: FleetSession, n: number, idleMax: number): RenderElement => {
    const st = FLEET_STATUS[s.status]
    const idle = s.status === 'idle'
    const badge = badgeOf(s)
    // when narrow THIS gives way, then the badge is cut, so the title keeps at least a cell
    const badgeW = Math.min(cellWidth(badge), cardInner - 2)
    const room = cardInner - badgeW - 1
    const showSelf = ctx.sessionId !== '' && s.sessionId === ctx.sessionId && room - (SELF_W + 1) >= DESC_MIN
    const title = say(`${st.icon} ${s.title}`, idle ? DT.text : DT.orangeBright, true)
    const top = row([
      { w: Math.max(1, room - (showSelf ? SELF_W + 1 : 0)), node: press(`suit-${n}`, () => ctx.openFleet(s.paneId), title) },
      showSelf && { w: SELF_W, node: say('THIS', DT.data, true) },
      { w: badgeW, node: say(badge, st.color, true), end: true },
    ])
    const today = `TODAY ${fmtBig(s.todayTokens)} · ${fmtUsd(s.todayCost)}`
    const fit = fitColumns({ ...SCOL, today: Math.min(SCOL.today, cellWidth(today)) }, ['today', 'spark', 'meter'], cardInner)
    const spark = idle ? sparkSvg(hourlyOf(s), SCOL.spark, idleMax, DT.orange, GLASS) : sparkSvg(beatsOf(s.stamps, now), SCOL.spark, undefined, st.color, GLASS)
    const run = s.runSince === undefined ? undefined : fmtAgo(now - s.runSince)
    const info = [s.model && shortModel(s.model), ...(idle ? [tr('fleet.toolCount', { n: s.tools })] : [s.tool, run])].filter(Boolean).join(' · ')
    const pct = s.contextPct
    const body = row([
      fit.col('spark', picture(spark, idle ? tr('alt.hourlyToday') : tr('alt.lastHour'), SCOL.spark, 1)),
      { w: fit.rest, node: say(info === '' ? '--' : info) },
      fit.col('meter', kit.meter(Math.round((pct ?? 0) / 10), SCOL.meter, ctxColor(pct), `CONTEXT ${pct ?? '--'}%`)),
      fit.col('pct', say(pct === undefined ? '--' : `${pct}%`, ctxColor(pct), true), END),
      fit.col('today', say(today, DT.orange), END),
    ])
    return idle ? kit.glass([top, body]) : card(top, [body], st.accent)
  }

  const fleetPage = (): RenderElement => {
    const fleetIcon = forDesktop(TAB_ICON.fleet)
    if (!ctx.herdr) {
      const off = across(
        [
          picture(ringSvg(RING_SMALL, 0, false, [], undefined, GLASS), tr('alt.herdrOff'), RING_SMALL.w, Math.ceil(RING_SMALL.h / 2)),
          stack([words(tr('fleet.needsHerdr'), DT.text, true, 'wrap'), words(tr('fleet.herdrHint'), DT.textSub, false, 'wrap')], { flexShrink: 1 }),
        ],
        { gap: 2, alignItems: 'center' },
      )
      return card(head(fleetIcon, tr('tab.fleet'), tr('fleet.needsHerdrShort')), [off], DT.orangeEdge)
    }
    const sec = fleetSections(fleet.sessions)
    const hourly = hourlyOf(fleet)
    const sigma = fleet.scanning ? 'Σ SCANNING…' : `Σ ${fmtBig(hourly.reduce((a, b) => a + b, 0))} TOK`
    const totals = fleetTotals(fleet.sessions)
    const stat = (label: string, value: string, color: string): RenderElement => tile([words(label), words(value, color, true)])
    const stats = [
      stat('AWAITING', String(sec.blocked.length), sec.blocked.length > 0 ? DT.fail : DT.textFaint),
      stat('IN FLIGHT', String(sec.working.length), sec.working.length > 0 ? DT.data : DT.textFaint),
      stat('STANDBY', String(sec.idle.length), DT.text),
      stat('TODAY', `${fmtBig(totals.tokens)} · ${fmtUsd(totals.cost)}`, DT.orange),
    ]
    const suitCount = fleet.linkLost ? words('FLEET LINK LOST', DT.fail, true) : words(`${fleet.sessions.length} SUITS`)
    const legion = card(headWith(fleetIcon, 'IRON LEGION', suitCount), [wrapped(stats)], fleet.linkLost ? DT.fail : undefined)

    const q = fleet.quota
    const ring = wide ? RING_BIG : RING_SMALL
    const gauges = QUOTA_WINDOWS.flatMap(({ key, label }) => {
      const w = q?.[key]
      if (!q || !w) return []
      const foot = windowFoot(w, q, now, wide)
      const used = `${Math.round(w.usedPct)}%`
      const lines = [
        words(label, DT.orange, true),
        words(used, foot.depleted ? DT.fail : DT.text, true),
        words(foot.t, foot.depleted ? DT.fail : DT.textSub),
      ]
      const dial = picture(ringSvg(ring, w.usedPct / 100, foot.depleted, [], undefined, GLASS), `${label} ${used}`, ring.w, Math.ceil(ring.h / 2))
      return [tile([across([dial, list(lines)], { gap: 2, alignItems: 'center' })])]
    })
    const reactor = gauges.length > 0 && card(head('⚡', 'ARC REACTOR', tr('title.quota')), [wrapped(gauges)])

    const burnRows = wide ? 5 : 3
    const ticks = cardInner >= 48 ? [0, 6, 12, 18] : [0, 12]
    const burn = card(head('🔥', 'TODAY BURN', sigma), [
      picture(burnSvg(hourly, cardInner, burnRows, new Date(now).getHours(), ticks, GLASS), `TODAY BURN ${sigma}`, cardInner, burnRows + 2),
    ])

    const idleMax = idleHourMax(sec.idle)
    // a part's cards under its heading, numbered on from the `before` cards above
    const section = (label: string, color: string, sessions: readonly FleetSession[], before: number): RenderElement[] =>
      sessions.length === 0 ? [] : [words(`${label} · ${sessions.length}`, color, true), ...sessions.map((s, i) => suitCard(s, before + i + 1, idleMax))]
    const active = [...sec.blocked, ...sec.working]
    const suits =
      fleet.sessions.length === 0
        ? card(head(fleetIcon, tr('tab.fleet')), [say(fleet.at === 0 ? tr('fleet.scanning') : tr('fleet.empty'))])
        : [section('▶ ACTIVE', DT.orange, active, 0), section('◇ STANDBY', DT.textSub, sec.idle, active.length)]
    return stack([legion, reactor, burn, suits])
  }

  const fleetDetailPage = (s: FleetSession): RenderElement => {
    const st = FLEET_STATUS[s.status]
    const LABEL_W = 8
    const valueW = Math.max(1, cardInner - LABEL_W - 1)
    const line = (label: string, value: string, color: string = DT.text, bold = false): RenderElement =>
      row([{ w: LABEL_W, node: say(label) }, { w: valueW, node: say(value, color, bold) }])
    const field = (label: string, value: string | undefined, color?: string): RenderElement =>
      value ? line(label, value, color) : line(label, tr('common.none'), DT.textFaint)
    const para = (label: string, text: string | undefined, max: number, color: string): RenderElement => {
      const lines = wrapCells(text ?? '', valueW, max)
      return list(lines.length === 0 ? [field(label, undefined)] : lines.map((l, i) => line(i === 0 ? label : '', l, color)))
    }
    // why its last jump failed: the error's first line that says something
    const failed = fleet.jumpError?.paneId === s.paneId ? fleet.jumpError.text.split('\n').map(l => l.trim()) : undefined
    const body = [
      list([
        field(tr('field.workspace'), s.workspace),
        field(tr('field.dir'), s.cwd),
        field(tr('field.model'), s.model && shortModel(s.model), DT.data),
        field(tr('field.idle'), s.lastAt === undefined ? undefined : fmtAgo(now - s.lastAt)),
        line(tr('field.today'), `${fmtBig(s.todayTokens)} tok · ${fmtUsd(s.todayCost)}`, DT.orange, true),
        line('Context', s.contextPct === undefined ? '--' : `${s.contextPct}%`, ctxColor(s.contextPct), true),
        field(tr('field.recentTools'), tr('fleet.tools', { n: s.tools })),
      ]),
      para(tr('field.lastPrompt'), s.lastUser, 3, DT.text),
      para(tr('field.lastReply'), s.lastReply, 5, DT.orangeBright),
      ...(failed ? [say(failed.find(l => l !== '') ?? '', DT.fail, true)] : []),
    ]
    return stack([
      backRow(() => ctx.go('fleet'), [pill('jump', tr('common.jump'), true, () => ctx.jump(s.paneId))]),
      card(headWith(st.icon, s.title, words(badgeOf(s), st.color, true)), body, st.accent),
    ])
  }

  // ---- 異動 -------------------------------------------------------------

  const cv = ctx.changes ?? { mode: 'session' as const, groups: [], pending: false, total: 0 }

  const CHANGE_MODES = [
    { mode: 'session', label: tr('changes.modeSessionShort') },
    { mode: 'unpushed', label: tr('changes.modeUnpushed') },
    { mode: 'commits', label: tr('changes.modeCommits') },
  ] as const

  // who changed a file: the main loop by name, a squad member by its mark, more than one as
  // the first and +N; 其他 for an unpushed file this session did not touch
  const actorOf = (actors: readonly string[]): { t: string; color: string; bold: boolean } => {
    const [first] = actors
    const more = actors.length > 1 ? ` +${actors.length - 1}` : ''
    if (first === undefined) return { t: tr('common.other'), color: DT.textFaint, bold: false }
    if (first === MAIN_ACTOR) return { t: `${tr('common.main')}${more}`, color: DT.data, bold: true }
    const member = view.roster.get(first)
    return { t: `MK${member ? `-${member.n}` : ''}${more}`, color: member?.color ?? DT.textSub, bold: false }
  }

  // a file's counts: … while git works, a word when they cannot say, else +add −del
  const entryCounts = (e: ChangeEntry): { w: number; node: RenderElement } => {
    const word = e.pending ? '…' : e.note
    if (word !== undefined) return { w: cellWidth(word), node: say(word) }
    const added = e.deleted ? 0 : cellWidth(`+${e.add}`) + 1
    return {
      w: (e.mark === undefined ? 0 : cellWidth(e.mark) + 1) + added + cellWidth(`−${e.del}`),
      node: across([e.mark !== undefined && words(e.mark), counts(e.add, e.del, e.deleted)]),
    }
  }

  const COUNT_MAX = 16

  const groupCard = (g: ChangeGroup): RenderElement => {
    const icon = forDesktop(CHANGE_ICON.repo)
    if (g.removed !== undefined) return card(head(icon, g.name), [say(tr('changes.removed', { n: g.removed }))])
    const cw = Math.min(COUNT_MAX, Math.max(1, ...g.entries.map(e => entryCounts(e).w)))
    const fit = fitColumns({ actor: 8, count: cw }, ['actor'], cardInner)
    const fileRow = (e: ChangeEntry): RenderElement => {
      const a = actorOf(e.actors)
      return row([
        fit.col('actor', say(a.t, a.color, a.bold)),
        { w: fit.rest, node: press(`chg-${e.key}`, () => ctx.openDiff?.(e.key), sayStart(e.label)) },
        fit.col('count', entryCounts(e).node, END),
      ])
    }
    const none = g.entries.length > 0 ? undefined : g.pending ? tr('common.computing') : tr('changes.noUnpushed')
    const lines = [g.note, g.error ?? none].filter(x => x !== undefined).map(x => say(x))
    const right = across([
      g.ahead ? words(`↑${g.ahead}`, DT.data, true) : null,
      words(tr('changes.files', { n: g.entries.length })),
      counts(g.add, g.del),
    ])
    return card(headWith(icon, g.name, right), [...lines, ...(g.entries.length > 0 ? [list(g.entries.map(fileRow))] : [])])
  }

  // the commits mode's repos: ★ those the session touched, the branch, ↑ unpushed and when
  // the last commit was made; each name opens its tree
  const repoListCard = (): RenderElement => {
    const cm = ctx.commits
    const rl = cm?.list
    const top = head(forDesktop(CHANGE_ICON.repo), cm?.cwdName ?? tr('repo.viewCommits'), rl && rl.rows.length > 0 ? `${rl.total} repos` : undefined)
    if (!cm || !rl || (rl.rows.length === 0 && rl.scanning)) return card(top, [say(tr('repo.scanning'))])
    if (rl.error !== undefined || rl.rows.length === 0) return card(top, [say(rl.error ?? tr('repo.notFound'))])
    const fit = fitColumns({ star: 1, branch: 14, ahead: 5, time: 10 }, ['branch', 'time'], cardInner)
    const rows = rl.rows.map(r =>
      row([
        fit.col('star', say(r.touched ? '★' : '', DT.data, true)),
        { w: fit.rest, node: press(`cm-repo-${r.repo}`, () => cm.openRepo(r.repo), say(r.name, r.touched ? DT.orange : DT.text, r.touched)) },
        fit.col('branch', say(r.branch ?? '')),
        fit.col('ahead', say(r.ahead ? `↑${r.ahead}` : '', DT.data, true), END),
        fit.col('time', say(r.pending ? tr('common.loading') : (r.error ?? relTime(cm.now - (r.time ?? 0))), DT.textFaint), END),
      ]),
    )
    return card(top, [list(rows), ...(rl.more > 0 ? [say(tr('repo.more', { n: rl.more }))] : [])])
  }

  const changesPage = (): RenderElement => {
    const inCommits = cv.mode === 'commits'
    const files = cv.groups.reduce((sum, g) => sum + g.entries.length, 0)
    const modes = CHANGE_MODES.map(m => pill(`chg-mode-${m.mode}`, m.label, m.mode === cv.mode, () => ctx.setChangesMode?.(m.mode)))
    const again = refresh('chg-refresh', () => (inCommits ? ctx.commits?.refreshList() : ctx.refreshChanges?.()))
    const top = head(forDesktop(TAB_ICON.changes), tr('tab.changes'), inCommits ? undefined : tr('changes.files', { n: files }))
    const header = card(top, [actions([...modes, ...(cv.mode !== 'session' ? [again] : [])])])
    if (inCommits) return stack([header, repoListCard()])
    const beyond = cv.mode === 'session' ? cv.total - MAX_LISTED : 0
    const none = cv.mode === 'session' ? tr('changes.noFiles') : tr('changes.noRepos')
    return stack([
      header,
      cv.groups.length === 0 ? card(head('📭', tr('title.noChanges')), [say(none)]) : cv.groups.map(groupCard),
      beyond > 0 && say(tr('changes.moreFiles', { n: beyond })),
    ])
  }

  // ---- diff -------------------------------------------------------------

  // a diff's rows close together: old and new line numbers, then the sign and text, added in
  // green, removed in red, hunk headers in ice blue, notes faint; a long line cut at the card
  const diffBody = (rows: readonly DiffRow[]): RenderElement[] => {
    if (rows.length === 0) return [say(tr('changes.noDiff'))]
    const shown = rows.slice(0, MAX_DIFF_ROWS)
    const numW = String(shown.reduce((m, r) => (numbered(r) ? Math.max(m, r.old ?? 0, r.new ?? 0) : m), 1)).length
    const textW = Math.max(1, cardInner - 2 * (numW + 1))
    const num = (n: number | undefined) => ({ w: numW, node: say(n === undefined ? '' : String(n), DT.textFaint), end: true })
    const out = shown.map(r => {
      const text = r.text.replace(/\r$/, '').replace(/\t/g, '    ')
      if (!numbered(r)) return row([{ w: cardInner, node: say(text, r.kind === 'hunk' ? DT.data : DT.textSub) }])
      const { sign, color } = DIFF_LOOK[r.kind]
      return row([num(r.old), num(r.new), { w: textW, node: say(`${sign}${text}`, color) }])
    })
    return [list([...out, ...(rows.length > MAX_DIFF_ROWS ? [say(tr('changes.moreLines', { n: rows.length - MAX_DIFF_ROWS }))] : [])])]
  }
  const diffOf = (rows: readonly DiffRow[] | Failed | undefined): RenderElement[] => answered(rows, diffBody, tr('common.computing'))

  // ‹ i / n › over a set of files
  const stepper = <T,>(prefix: string, files: readonly T[], at: number, open: (file: T) => void): RenderElement[] => {
    const step = (i: number) => () => {
      const next = files[i]
      if (next) open(next)
    }
    return [pill(`${prefix}-prev`, '‹', false, step(at - 1)), words(`${at + 1} / ${files.length}`), pill(`${prefix}-next`, '›', false, step(at + 1))]
  }

  const changeDiffPage = (): RenderElement => {
    const files = cv.groups.flatMap(g => g.entries.map(e => ({ g, e })))
    const at = files.findIndex(x => x.e.key === ctx.diff?.key)
    const file = files[at]
    if (!file) return changesPage()
    const { g, e } = file
    const a = actorOf(e.actors)
    const who = kit.text(a.t, { color: a.color, bold: a.bold })
    const mode = CHANGE_MODES.find(m => m.mode === cv.mode)?.label ?? ''
    const title = list([
      <Box overflow="hidden">{sayStart(`${g.name}/${e.label}`, DT.orange, true)}</Box>,
      across([who, entryCounts(e).node, words(mode)], { gap: 2 }),
    ])
    return stack([backRow(() => ctx.go('changes'), stepper('diff', files, at, x => ctx.openDiff?.(x.e.key))), card(title, diffOf(ctx.diff?.rows))])
  }

  // ---- commits ----------------------------------------------------------

  const refText = ({ kind, name }: RefLabel): string =>
    kind === 'remote' ? name : kind === 'tag' ? `${forDesktop(COMMIT_ICON.tag)} ${name}` : branchText(name)

  const remoteLines = (r: RepoPage, cm: CommitsCtx): RenderElement[] =>
    answered(
      r.remotes,
      ({ remotes, fetchedAt }) => {
        if (remotes.length === 0) return [say(tr('remote.none'))]
        const NAME_W = 10
        const urls = remotes.slice(0, MAX_REMOTES).map(x =>
          row([
            { w: NAME_W, node: say(`${forDesktop(COMMIT_ICON.remote)} ${x.name}`, DT.data) },
            { w: Math.max(1, cardInner - NAME_W - 1), node: sayStart(x.url, DT.textSub) },
          ]),
        )
        const when = words(fetchedAt === undefined ? tr('remote.neverFetched') : `fetch ${relTime(cm.now - fetchedAt)}`)
        const fetch = r.fetching ? words(tr('remote.fetching'), DT.textFaint) : pill('cm-fetch', 'fetch', false, () => cm.fetch())
        return [
          list(urls),
          ...(remotes.length > MAX_REMOTES ? [say(tr('remote.more', { n: remotes.length - MAX_REMOTES }))] : []),
          across([when, fetch], { gap: 2, alignItems: 'center' }),
          ...(r.fetchError !== undefined ? [say(r.fetchError, DT.fail)] : []),
        ]
      },
      tr('remote.loading'),
    )

  // the commits: each row its lanes, short sha (bright when made this session), ↑ when not
  // pushed, the subject (the press that opens its diff), refs when there is room and its age
  const logBody = (t: Exclude<RepoPage['tree'], Failed | undefined>, cm: CommitsCtx): RenderElement[] => {
    if (t.commits.length === 0) return [say(tr('repo.noCommits'))]
    const rows = commitRows(t, cm.startedAt)
    const gw = graphWidth(rows.map(r => r.graph)) + (rows.some(r => r.graph.overflow) ? 1 : 0)
    const fit = fitColumns({ graph: gw, sha: 7, up: 1, refs: 18, age: 6 }, ['refs', 'age'], cardInner)
    const commitRow = ({ commit, graph, session, unpushed, refs }: (typeof rows)[number]): RenderElement => {
      const { sha } = commit
      const lanes = [graph.cells.map(c => words(forDesktop(c.ch), laneDt(c.lane))), graph.overflow && words('…', DT.textFaint)]
      return row([
        fit.col('graph', across(lanes, {})),
        fit.col('sha', say(sha.slice(0, 7), session ? DT.data : DT.textSub, session)),
        fit.col('up', say(unpushed ? '↑' : '', DT.data, true)),
        { w: fit.rest, node: press(`cm-commit-${sha}`, () => cm.openCommit(sha), say(oneLine(commit.subject), DT.text)) },
        fit.col('refs', across(refs.map(ref => say(refText(ref), REF_COLOR[ref.kind])), { gap: 1, overflow: 'hidden' })),
        fit.col('age', say(fmtAgo(cm.now - commit.time), DT.textFaint), END),
      ])
    }
    return [list(rows.map(commitRow))]
  }

  const marksOf = (marks: readonly (string | false)[]): string => marks.filter(Boolean).join(' ')

  // the branches: ◉ the current one, 進行中, then 只在遠端 and gone each folded to one press;
  // the name opens its tree
  const branchBody = (b: BranchList, cm: CommitsCtx, open: { remote: boolean; gone: boolean }): RenderElement[] => {
    if (b.total === 0) return [say(tr('branch.none'))]
    const statusOf = (r: BranchRow): string =>
      marksOf([
        r.ahead > 0 && `↑${r.ahead}`,
        r.behind > 0 && `↓${r.behind}`,
        r.gone && 'gone',
        r.kind !== 'remote' && !r.upstream && tr('branch.noUpstream'),
        r.merged && tr('branch.merged'),
      ])
    const drawn = [...(b.current ? [b.current] : []), ...b.active.rows, ...(open.remote ? b.remote.rows : []), ...(open.gone ? b.gone.rows : [])]
    const statusW = Math.min(20, Math.max(0, ...drawn.map(r => cellWidth(statusOf(r)))))
    const nameW = Math.max(4, Math.min(28, cardInner - 1 - 2 - DESC_MIN, Math.max(8, ...drawn.map(r => cellWidth(r.name)))))
    const fit = fitColumns({ mark: 1, name: nameW, status: statusW, age: 4 }, ['status', 'age'], cardInner)
    const branchRow = (r: BranchRow): RenderElement => {
      const look = BRANCH_LOOK[r.kind]
      return row([
        fit.col('mark', say(look.icon, look.color)),
        fit.col('name', press(`cm-branch-${r.ref}`, () => cm.openBranch(r.ref), say(r.name, look.name, r.kind === 'current'))),
        fit.col('status', say(statusOf(r), r.ahead > 0 ? DT.ok : DT.textSub)),
        // an empty status column is not drawn: its gap goes to the subject
        { w: fit.rest + (fit.on('status') && statusW === 0 ? 1 : 0), node: say(oneLine(r.subject)) },
        fit.col('age', say(fmtAgo(cm.now - r.time), DT.textFaint), END),
      ])
    }
    const group = (g: BranchList['active']): RenderElement[] => [list(g.rows.map(branchRow)), ...(g.more > 0 ? [say(tr('branch.more', { n: g.more }))] : [])]
    const folding = (key: 'remote' | 'gone', title: string, note: string, toggle: () => void): RenderElement[] => {
      const g = b[key]
      if (g.rows.length === 0) return []
      const label = `${open[key] ? '▾' : '▸'} ${title} ${tr('branch.count', { n: g.rows.length + g.more })}${note}`
      return [press(`cm-branches-${key}`, () => toggle(), say(label, DT.orange)), ...(open[key] ? group(g) : [])]
    }
    return [
      ...(b.current ? [list([branchRow(b.current)])] : []),
      ...(b.active.rows.length > 0 ? [say(tr('branch.active', { n: b.active.rows.length + b.active.more })), ...group(b.active)] : []),
      ...folding('remote', tr('branch.remoteOnly'), '', cm.toggleRemote),
      ...folding('gone', 'gone', tr('branch.goneNote'), cm.toggleGone),
    ]
  }

  // the stashes, shared by every worktree of the repo; a message opens its diff
  const stashBody = (s: readonly StashInfo[], cm: CommitsCtx): RenderElement[] => {
    const fit = fitColumns({ name: 10, branch: 14, age: 4 }, ['branch', 'age'], cardInner)
    const rows = s.map(x =>
      row([
        fit.col('name', say(x.name, DT.data)),
        fit.col('branch', say(x.branch === '' ? '' : branchText(x.branch))),
        { w: fit.rest, node: press(`cm-stash-${x.sha}`, () => cm.openStash(x.sha), say(oneLine(x.message), DT.text)) },
        fit.col('age', say(fmtAgo(cm.now - x.time), DT.textFaint), END),
      ]),
    )
    return [say(tr('stash.shared'), DT.textFaint), rows.length === 0 ? say(tr('stash.none')) : list(rows)]
  }

  // the worktrees: ◉ the repo's own, its branch (or the detached sha), its uncommitted files,
  // 已不存在 when pruned, locked, agent; a path (not a pruned one) opens its tree
  const worktreeBody = (w: readonly WorktreeRow[], cm: CommitsCtx): RenderElement[] => {
    if (w.length === 0) return [say(tr('worktree.none'))]
    const fit = fitColumns({ mark: 1, branch: 18, marks: 12 }, ['branch'], cardInner)
    const treeRow = (x: WorktreeRow): RenderElement => {
      const dirty = x.dirty === undefined ? '' : x.dirty > 0 ? `±${x.dirty}` : tr('worktree.clean')
      const marks = marksOf([x.prunable ? tr('worktree.missing') : dirty, x.locked && 'locked', x.agent && 'agent'])
      const name = sayStart(x.name, x.main ? DT.data : DT.text, x.main)
      return row([
        fit.col('mark', say(x.main ? COMMIT_ICON.head : COMMIT_ICON.node, x.main ? DT.data : DT.ok)),
        { w: fit.rest, node: x.prunable ? name : press(`cm-wt-${x.path}`, () => cm.openWorktree(x.path), name) },
        fit.col('branch', x.branch !== undefined ? say(branchText(x.branch)) : say(`detached ${x.head.slice(0, 7)}`, DT.textFaint)),
        fit.col('marks', say(marks, x.prunable ? DT.fail : x.dirty ? DT.orange : DT.textFaint), END),
      ])
    }
    return [list(w.map(treeRow))]
  }

  const commitTreePage = (cm: CommitsCtx, r: RepoPage): RenderElement => {
    const ready = r.tree !== undefined && !isFailed(r.tree) ? r.tree : undefined
    const summary = ready && [
      words(branchText(ready.branch)),
      ready.ahead > 0 && words(`↑${ready.ahead}`, DT.data, true),
      words(`${ready.commits.length} commits`, DT.textFaint),
    ]
    // each sub-page: its label, its count once known and what it lists
    const VIEWS = {
      log: { label: tr('repo.viewCommits'), n: undefined, body: () => answered(r.tree, t => logBody(t, cm)) },
      branches: {
        label: tr('repo.viewBranches'),
        n: r.counts.branches,
        body: () => answered(r.branches, b => branchBody(b, cm, { remote: r.remoteOpen, gone: r.goneOpen })),
      },
      stash: { label: 'Stash', n: r.counts.stash, body: () => answered(r.stashes, s => stashBody(s, cm)) },
      worktrees: { label: 'Worktree', n: r.counts.worktrees, body: () => answered(r.worktrees, w => worktreeBody(w, cm)) },
    }
    const pills = (['log', 'branches', 'stash', 'worktrees'] as const).map(v => {
      const { label, n } = VIEWS[v]
      return pill(`cm-view-${v}`, n === undefined ? label : `${label} ${n}`, v === r.view, () => cm.setView(v))
    })
    const shown = VIEWS[r.view]
    return stack([
      backRow(() => cm.back(), [refresh('cm-refresh', () => cm.refreshTree())]),
      card(headWith(forDesktop(CHANGE_ICON.repo), r.name, across(summary ?? [])), [...remoteLines(r, cm), actions(pills)]),
      card(head(r.view === 'log' ? forDesktop(COMMIT_ICON.branch) : '📂', shown.label), shown.body()),
    ])
  }

  // one file of a commit's or a stash's at a time under what it is, its words and its repo: the
  // file's path and counts, ‹ › to the others, then its diff
  type FileSet = { files: readonly NumstatRow[] | Failed | undefined; file?: NumstatRow | undefined; rows: DiffRow[] | Failed | undefined }
  const fileDiffPage = (mark: string, about: string, repo: string, d: FileSet, prefix: string, open: (path: string) => void, empty: string): RenderElement => {
    const { files, file } = d
    const known = files && !isFailed(files) && file ? files : []
    const at = Math.max(0, known.findIndex(x => x.path === file?.path))
    const nav = known.length > 0 ? stepper(prefix, known, at, x => open(x.path)) : []
    const what = across([words(mark, DT.data, true), say(oneLine(about), DT.orange, true)], { gap: 1, flexShrink: 1, overflow: 'hidden' })
    const title = across([what, words(repo)], { justifyContent: 'space-between', gap: 1 })
    const body = answered(files, all => {
      if (all.length === 0 || !file) return [say(empty)]
      const path = (
        <Box flexGrow={1} flexShrink={1} overflow="hidden">
          {sayStart(file.path, DT.orangeBright, true)}
        </Box>
      )
      return [across([path, file.binary ? words(tr('common.binary')) : counts(file.add, file.del)]), ...diffOf(d.rows)]
    })
    return stack([backRow(() => ctx.go('commitTree'), nav), card(title, body)])
  }

  // ---- 分流 -------------------------------------------------------------

  // a sub-page whose session, file, repo, commit or stash left is the page above it
  if (ctx.page === 'fleet' || ctx.page === 'fleetDetail') {
    const session = ctx.page === 'fleetDetail' ? fleet.sessions.find(s => s.paneId === ctx.paneId) : undefined
    return session ? fleetDetailPage(session) : fleetPage()
  }
  if (ctx.page === 'changeDiff') return changeDiffPage()
  const cm = ctx.commits
  if (ctx.page === 'changes' || !cm?.repo) return changesPage()
  const repo = cm.repo
  if (ctx.page === 'commitDiff' && cm.diff) {
    const { commit } = cm.diff
    return fileDiffPage(commit.sha.slice(0, 7), commit.subject, repo.name, cm.diff, 'cdiff', cm.openFile, tr('commit.noFiles'))
  }
  if (ctx.page === 'stashDiff' && cm.stashDiff) {
    const { stash } = cm.stashDiff
    return fileDiffPage(stash.name, stash.message, repo.name, cm.stashDiff, 'sdiff', cm.openStashFile, tr('stash.noFiles'))
  }
  return commitTreePage(cm, repo)
}

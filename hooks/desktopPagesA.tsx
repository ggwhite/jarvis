import type { RenderElement } from 'claude-code'

import { MIN_EVENT_ROWS } from './cockpit'
import type { Ctx, Seg } from './cockpit'
import { DESC_MIN, fitColumns, oneLine } from './desktopKit'
import type { Col, Kit } from './desktopKit'
import { DT } from './desktopTheme'
import { t as tr } from './i18n'
import type { MsgKey } from './i18n'
import { ROLE_ICON, TAB_ICON, forDesktop } from './icons'
import {
  FAMILY_NAME,
  MAX_EVENTS,
  ROLES,
  ROLE_LABEL,
  THEME,
  WORKFLOW_TYPE,
  dispatchRoleOf,
  elapsedMs,
  eventRows,
  familyOf,
  fitCells,
  fmtClock,
  fmtDate,
  fmtDur,
  fmtK,
  fmtMs,
  fmtReadout,
  fmtUsd,
  phaseOf,
  roleBreakdown,
  shortModel,
  tokenTotal,
  tokensOf,
} from './jarvis'
import type { Cockpit, EventRow, Outcome, Phase, Role } from './jarvis'
import { actSeg, lessonRows } from './lessonsView'
import { EMPTY_BOARD, boardCounts, boardGroups, countsText, groupStatus, isFresh, itemFresh, itemRunning, itemStartedAt, itemStatus } from './tasks'
import type { TaskGroup } from './tasks'
import { EMPTY_TEXT, TOOL_MAX, isFolded, topicFolded, topicKey } from './tasksView'
import type { JarvisAgent, JarvisPage, JarvisSubtask, JarvisTaskItem, JarvisTaskStatus } from '../types'

const roleShown = (ctx: Pick<Ctx, 'role'>): Role | undefined => ROLES.find(r => r === ctx.role)

// The page a subagent's page was opened from: a known role's, else the now page.
const cameFrom = (ctx: Pick<Ctx, 'role' | 'detailFrom'>): JarvisPage => (ctx.detailFrom === 'roleDetail' && roleShown(ctx) ? 'roleDetail' : 'now')

// The page drawn for `ctx.page`: a detail page whose subagent left the list is the page it was
// opened from, a role page of no known role the stats page.
export function shownPageA(view: Cockpit, ctx: Pick<Ctx, 'page' | 'agentId' | 'role' | 'detailFrom'>): JarvisPage {
  if (ctx.page === 'detail' && ![...view.running, ...view.stale, ...view.finished].some(a => a.id === ctx.agentId)) return cameFrom(ctx)
  if (ctx.page === 'roleDetail' && !roleShown(ctx)) return 'stats'
  return ctx.page
}

// how a call went: its mark, the mark's color and its words'
const OUTCOME: Record<Outcome, { mark: string; color: string; desc: string }> = {
  ok: { mark: '✓', color: DT.ok, desc: DT.text },
  recovered: { mark: '↻', color: DT.orangeBright, desc: DT.orangeBright },
  failed: { mark: '✗', color: DT.fail, desc: DT.fail },
}

type EventLook = { who?: boolean; plain?: boolean; room?: number }

// A card of events in fixed columns under a header: where the card is narrow the time, the
// tool, the time taken and then who give way, leaving the description and the result. Without
// `who` it leaves out who ran each call; `plain` colors a call's result alone.
export function eventsCard(kit: Kit, top: RenderElement, events: readonly EventRow[], empty: string, look: EventLook = {}): RenderElement {
  const { words, say, row } = kit
  const { who = true, plain = false, room = kit.cardInner } = look
  const widths: Record<string, number> = { time: 8, ...(who ? { who: 6 } : {}), tool: 10, took: 6, mark: 4 }
  const fit = fitColumns(widths, ['time', 'tool', 'took', 'who'], room)
  const line = (time: string, actor: RenderElement, tool: RenderElement, desc: RenderElement, took: string, mark: RenderElement): RenderElement =>
    row([
      fit.col('time', say(time)),
      fit.col('who', actor),
      fit.col('tool', tool),
      { w: fit.rest, node: desc },
      fit.col('took', say(took), { end: true }),
      fit.col('mark', mark, { end: true }),
    ])
  const header = line(tr('col.time'), say(tr('col.who')), say(tr('col.tool')), say(tr('col.desc')), tr('col.took'), say(tr('col.result')))
  const lines = events.map(r => {
    if (r.kind === 'break') return kit.cell({ w: room, node: say(`── ${fmtDate(r.ts)} ${'─'.repeat(room)}`, DT.textFaint) })
    const { ev } = r
    const { mark, color, desc } = OUTCOME[r.outcome]
    return line(
      fmtClock(ev.ts),
      say(kit.actorName(ev.actor), DT.orange),
      say(ev.tool, DT.text, true),
      say(oneLine(ev.desc), plain ? DT.text : desc),
      fmtMs(ev.ms),
      (plain ? words : say)(mark, color, true),
    )
  })
  return kit.card(top, lines.length === 0 ? [words(empty)] : [header, ...lines], undefined, true)
}

// The newest rows of an event page (dated rules count): the room left under the title, the
// tabs and the card's own frame, `used` rows of it.
const newest = (kit: Kit, events: Cockpit['events'], used: number): EventRow[] =>
  eventRows(events).slice(-Math.max(MIN_EVENT_ROWS, kit.rows - used))

// A card's top line with more beside its title, words on the right.
const topLine = (kit: Kit, left: readonly RenderElement[], right: RenderElement): RenderElement =>
  kit.across([kit.across(left), right], { justifyContent: 'space-between' })

// The event log: every call this session kept, held at the pause while paused.
function logPage(kit: Kit): RenderElement {
  const { ctx, view, words } = kit
  const total = view.events.length
  const list = ctx.paused ? view.events.slice(0, Math.max(0, total - ctx.fresh)) : view.events
  const title = [words(`📜 ${tr('tab.log')}`, DT.orange, true), ...(ctx.paused ? [words(tr('log.paused', { n: ctx.fresh }), DT.data, true)] : [])]
  const pause = ctx.paused ? `▶ ${tr('common.resume')}` : `⏸ ${tr('common.pause')}`
  return kit.stack([
    kit.wrapped([kit.pill('pause', pause, ctx.paused, ctx.pause)]),
    eventsCard(kit, topLine(kit, title, words(tr('log.total', { total, max: MAX_EVENTS }))), newest(kit, list, 14), tr('log.noCalls')),
  ])
}

// ---- 子代理 ----

// a squad member's phase: in a word, as its page's status, as its run's icon, and its color
const PHASE: Record<Phase, { word: string; status: string; icon: string; color: string }> = {
  init: { word: 'INIT', status: '◌ INITIALIZING…', icon: '◌', color: DT.data },
  active: { word: 'ACTIVE', status: 'ACTIVE', icon: '', color: DT.data },
  waiting: { word: 'WAITING', status: '⏳ WAITING ON BACKGROUND', icon: '⏳', color: DT.data },
  complete: { word: 'COMPLETE', status: '✅ MISSION COMPLETE', icon: '✅', color: DT.ok },
  failed: { word: 'FAILED', status: '❌ MISSION FAILED', icon: '❌', color: DT.fail },
  lost: { word: 'LOST', status: '? SIGNAL LOST', icon: '?', color: DT.fail },
}
export const phaseLook = (a: JarvisAgent, now: number) => PHASE[phaseOf(a, now)]

// a squad member's mark: ⌜MK-N⌝ while it runs, ⌞MK-N⌟ once done; a bare MK without a number
const markOf = (a: JarvisAgent, n: number): string => {
  const [open, close] = a.status === 'running' ? ['⌜', '⌝'] : ['⌞', '⌟']
  return `${open}${n < 1 ? 'MK' : `MK-${n}`}${close}`
}

// a token count: 1.2k, 61k, 2.4M
const tokens = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : fmtK(n))

// The page's own presses above it: 返回 always, on the key the cell grid gives it.
const actionsRow = (kit: Kit, to: JarvisPage): RenderElement =>
  kit.wrapped([kit.pill('back', `← ${tr('common.back')}`, false, () => kit.ctx.go(to))])

// One subagent: 返回 (to the role page it was opened from, else the now page), its record as
// labelled fields, then its own calls.
function detailPage(kit: Kit): RenderElement {
  const { view, ctx, words, cell } = kit
  const back = actionsRow(kit, cameFrom(ctx))
  const a = kit.listed().find(x => x.id === ctx.agentId)
  if (a === undefined) return back
  const member = kit.memberOf(a.id)
  const phase = phaseLook(a, view.now)
  const LABEL_W = 8
  const valueW = Math.max(1, kit.cardInner - LABEL_W - 1)
  const field = (label: string, value: string, color: string = DT.text, bold = false, wrap: 'wrap' | 'truncate' = 'truncate'): RenderElement =>
    kit.across([cell({ w: LABEL_W, node: words(label), spill: true }), cell({ w: valueW, node: kit.text(value, { color, bold, wrap }) })])
  const status = phase === PHASE.active ? `${ctx.frame} ${phase.status}${a.tool !== '' ? ` · ${a.tool}` : ''}` : phase.status
  const cacheRead = a.cacheRead > 0 && tr('detail.cacheRead', { n: tokens(a.cacheRead) })
  const cacheWrite = a.cacheWrite > 0 && tr('detail.cacheWrite', { n: tokens(a.cacheWrite) })
  const cache = [cacheRead, cacheWrite].filter(Boolean).join(' · ')
  const run = `${a.runId || tr('common.noId')}${a.agentIndex !== undefined ? tr('detail.agentIndex', { n: a.agentIndex }) : ''}`
  const type = a.type === WORKFLOW_TYPE ? 'workflow' : a.type
  const title = [words(markOf(a, member.n), member.color, true), words(`👥 ${tr('title.subagents')} · ${type}`, DT.orange, true)]
  const fields = [
    field(tr('field.type'), a.type, member.color, true),
    field(tr('field.model'), shortModel(a.model)),
    field(tr('field.status'), status, phase.color, true),
    field(tr('field.task'), a.description, DT.text, false, 'wrap'),
    field(tr('field.started'), fmtClock(a.runStartedAt), DT.textSub),
    field(tr('field.elapsed'), fmtDur(elapsedMs(a, view.now)), DT.orangeBright, true),
    field('Token', tr('detail.tokens', { input: tokens(a.input), output: tokens(a.output) }), DT.data),
    cache !== '' && field(tr('field.cache'), cache, DT.data),
    a.runId !== undefined && field('Workflow', run, DT.textSub),
  ]
  const own = view.events.filter(ev => ev.actor === a.id)
  const ownTop = topLine(kit, [words(`📜 ${tr('tab.log')}${tr('log.thisSubagent')}`, DT.orange, true)], words(tr('log.count', { n: own.length })))
  return kit.stack([
    back,
    kit.card(topLine(kit, title, words(phase.word, phase.color, true)), [kit.stack(fields, {})], DT.orangeEdge),
    eventsCard(kit, ownTop, newest(kit, own, 30), tr('log.subagentNoCalls'), { who: false }),
  ])
}

// ---- 角色 ----

// a model's name as the dispatch card keys it: the family where it has one
const modelName = (model: string): string => {
  const family = familyOf(model)
  return family ? FAMILY_NAME[family] : shortModel(model)
}

// One role: 返回 (to the stats page), its runs by model, most first, as bars beside their
// count, tokens, cost, mean time and failures; then each run, newest first, its mark the press
// that opens its page.
function rolePage(kit: Kit): RenderElement {
  const { view, ctx, memberOf, row, cardInner } = kit
  const listed = kit.listed()
  const back = actionsRow(kit, 'stats')
  const role = roleShown(ctx)
  if (role === undefined) return back
  const runs = listed
    .map((a, i) => ({ a, i }))
    .filter(x => dispatchRoleOf(x.a) === role)
    .sort((x, y) => memberOf(y.a.id).n - memberOf(x.a.id).n || y.a.runStartedAt - x.a.runStartedAt || x.i - y.i)
    .map(x => x.a)
  const say = (t: string, color: string = DT.textSub, bold = false): RenderElement => kit.text(t, { color, bold, wrap: 'truncate' })
  const top = kit.head(ROLE_ICON[role], ROLE_LABEL[role], tr('common.runs', { n: runs.length }))
  if (runs.length === 0) return kit.stack([back, kit.card(top, [kit.words(tr('role.empty'))], DT.orangeEdge)])

  // the models: where the card is narrow the mean time, the cost and the tokens give way to the
  // bar; with no cell left for the bar the failures go, then the bar: the label and count stay
  const groups = roleBreakdown(listed, role, view.now)
  const BAR_MIN = 6
  const least = { label: 8, count: 6 }
  const widths: Record<string, number> = { ...least, tok: 6, cost: 8, avg: 10, ...(groups.some(g => g.failed > 0) ? { fail: 7 } : {}) }
  const roomy = fitColumns(widths, ['avg', 'cost', 'tok'], cardInner, BAR_MIN)
  const models = roomy.free < 1 ? fitColumns<Record<string, number>>(least, [], cardInner) : roomy
  const modelRows = groups.map(g => {
    const count = tr('common.runs', { n: g.count })
    return row([
      models.col('label', say(g.label, DT.text, true)),
      models.free >= 1 && { node: kit.bar(models.free, g.count / runs.length, g.failed, `${g.label} ${count}`) },
      models.col('count', say(count, DT.orangeBright, true), { end: true }),
      models.col('tok', say(fmtK(g.tokens), DT.data), { end: true }),
      models.col('cost', g.cost === undefined ? say(tr('common.unpriced'), DT.textFaint) : say(`≈${fmtUsd(g.cost)}`, DT.text), { end: true }),
      models.col('avg', say(tr('common.avg', { v: fmtReadout(g.avgMs) })), { end: true }),
      models.col('fail', say(g.failed > 0 ? `FAIL ${g.failed}` : '', DT.fail), { end: true }),
    ])
  })

  // the runs: where the card is narrow the model, the tokens, the time and last the description
  // give way: the mark and its icon stay
  const fit = fitColumns({ mk: 8, icon: 2, model: 8, dur: 7, tok: 6 }, ['model', 'tok', 'dur'], cardInner)
  const runRow = (a: JarvisAgent): RenderElement => {
    const phase = phaseLook(a, view.now)
    const live = a.status === 'running'
    const { n, color } = memberOf(a.id)
    const tok = tokenTotal(tokensOf(a))
    const mark = kit.text(markOf(a, n), { color: live ? color : DT.textSub, bold: live })
    return row([
      fit.col('mk', kit.press(`role-run-${n}`, () => ctx.open(a.id, 'roleDetail'), mark), { spill: true }),
      fit.col('icon', say(phase.icon || ctx.frame, phase.color)),
      fit.col('model', say(modelName(a.model))),
      fit.free >= DESC_MIN && { w: fit.rest, node: say(a.description, live ? DT.text : DT.textSub) },
      fit.col('dur', say(fmtReadout(elapsedMs(a, view.now)), live ? DT.orangeBright : DT.textSub, live), { end: true }),
      fit.col('tok', say(live && tok === 0 ? '' : fmtK(tok), DT.textFaint), { end: true }),
    ])
  }
  const max = Math.max(3, kit.rows - 16 - groups.length)
  const shown = runs.length > max ? runs.slice(0, max - 1) : runs
  const more = runs.length > max ? [kit.words(tr('common.more', { n: runs.length - shown.length }))] : []
  return kit.stack([
    back,
    kit.card(top, modelRows, DT.orangeEdge),
    kit.card(kit.head('📋', tr('title.dispatchLog'), `${ROLE_ICON[role]} ${ROLE_LABEL[role]}`), [...shown.map(runRow), ...more], undefined, true),
  ])
}

// ---- 任務 ----

// a task row's column past its title, and when it gives way (higher first)
type TaskCol = Col & { w: number; drop: number }

const STATUS_WORD: Record<JarvisTaskStatus, { t: MsgKey; color: string }> = {
  in_progress: { t: 'tasks.wordRunning', color: DT.data },
  pending: { t: 'tasks.wordPlanned', color: DT.textSub },
  completed: { t: 'tasks.wordDone', color: DT.ok },
}

// the board's three parts in order, each under its heading
const TASK_SECTIONS = [
  ['running', 'tasks.running'],
  ['planned', 'tasks.planned'],
  ['done', 'tasks.done'],
] as const

// an item's or a subtask's indent under the row it belongs to
const TASK_INDENT = 2
// a status icon's cells
const ICON_W = 2

type Fold = { id: string; folded: boolean }

// A status's icon and its title's look: running lit, just completed bright.
type TaskLook = { icon: string; iconColor: string; title: string; bold: boolean }
function taskLook(status: JarvisTaskStatus, running: boolean, fresh: boolean): TaskLook {
  if (status === 'in_progress' && running) return { icon: '◉', iconColor: DT.data, title: DT.orangeBright, bold: true }
  if (status === 'completed') return { icon: '✓', iconColor: fresh ? DT.orangeBright : DT.ok, title: fresh ? DT.orangeBright : DT.textSub, bold: false }
  return { icon: '○', iconColor: DT.textSub, title: DT.text, bold: false }
}

// The task board: each request or topic a raised tile under its part's heading; an item's row
// its icon, title (the press that folds or opens it), status, done/total and time; each
// subtask its icon, title, the tool its member runs, how its run stands, its time and MK-N.
function tasksPage(kit: Kit): RenderElement {
  const { view, ctx, say, cell } = kit
  const board = ctx.tasks ?? EMPTY_BOARD
  const folds = ctx.taskFolds ?? {}
  const listed = kit.listed()
  const now = view.now
  // a tile's inside: the card's less the tile's frame and padding
  const tileInner = Math.max(12, kit.cardInner - 4)

  // A row `w` cells wide: the icon, the title (with `fold`, the press that folds (▾) or opens
  // (▸) what is under it), then the columns kept; those that would leave the title under
  // DESC_MIN cells give way in their order.
  const row = (w: number, look: TaskLook, text: string, cols: readonly TaskCol[], fold?: Fold): RenderElement => {
    let kept = [...cols]
    const free = () => w - ICON_W - 1 - kept.reduce((sum, c) => sum + c.w + 1, 0)
    while (kept.length > 0 && free() < DESC_MIN) {
      const worst = Math.max(...kept.map(c => c.drop))
      kept = kept.filter(c => c.drop !== worst)
    }
    const toggle = fold && ctx.toggleTask
    const title = kit.text(toggle ? `${fold.folded ? '▸' : '▾'} ${text}` : text, { color: look.title, bold: look.bold, wrap: 'truncate' })
    return kit.row([
      { w: ICON_W, node: say(look.icon, look.iconColor) },
      { w: Math.max(1, free()), node: toggle ? kit.press(`task-${fold.id}`, () => toggle(fold.id, !fold.folded), title) : title },
      ...kept.map(c => ({ ...c, end: true })),
    ])
  }

  const indented = (body: readonly RenderElement[]): RenderElement[] => (body.length === 0 ? [] : [kit.stack(body, { paddingLeft: TASK_INDENT })])

  const timeCol = (ms: number, drop: number, color?: string): TaskCol => ({ w: 7, node: say(fmtReadout(ms), color), drop })

  // An item's or topic's row and, under it, what it came to; its right columns are its status,
  // done/total and, while running, the time since it began: the time gives way first, the
  // status last.
  type Entry = { status: JarvisTaskStatus; look: TaskLook; title: string; done: number; total: number; since?: number; result?: string; fold?: Fold }
  const entryRows = (w: number, e: Entry): RenderElement[] => {
    const word = STATUS_WORD[e.status]
    const cols = [
      { w: 6, node: say(tr(word.t), word.color), drop: 1 },
      ...(e.total > 0 ? [{ w: 5, node: say(`${e.done}/${e.total}`), drop: 2 }] : []),
      ...(e.since === undefined ? [] : [timeCol(now - e.since, 3, DT.data)]),
    ]
    const head = row(w, e.look, e.title, cols, e.fold)
    if (!e.result) return [head]
    return [head, kit.across([cell({ w: ICON_W, node: say(' ') }), cell({ w: Math.max(1, w - ICON_W - 1), node: say(`→ ${e.result}`) })])]
  }

  // a subtask's right columns: its member's tool, how its run stands, its time, then MK-N,
  // which gives way last; without a member, its own time while running
  const subtaskCols = (s: JarvisSubtask): TaskCol[] => {
    if (s.agentId === undefined) return s.status === 'in_progress' && s.startedAt !== undefined ? [timeCol(now - s.startedAt, 2, DT.data)] : []
    const member = view.roster.get(s.agentId)
    const mk = { w: 6, node: say(member ? `MK-${member.n}` : 'MK', member?.color ?? DT.orange), drop: 0 }
    const a = listed.find(x => x.id === s.agentId)
    if (a === undefined) return [mk]
    const stands = (key: MsgKey, color: string): TaskCol => ({ w: 4, node: say(tr(key), color), drop: 1 })
    const took = timeCol(elapsedMs(a, now), 2)
    if (a.status === 'stale') return [stands('member.stale', DT.fail), mk]
    if (a.status === 'done') return [stands('member.done', DT.ok), took, mk]
    if (a.status === 'failed') return [stands('member.failed', DT.fail), took, mk]
    if (a.waiting === true) return [stands('member.waiting', DT.data), took, mk]
    return [...(a.tool === '' ? [] : [{ w: TOOL_MAX, node: say(fitCells(a.tool, TOOL_MAX), DT.data), drop: 3 }]), took, mk]
  }
  const subtaskRow = (s: JarvisSubtask, w: number): RenderElement =>
    row(w, taskLook(s.status, s.status === 'in_progress', isFresh(s, now)), s.title, subtaskCols(s))

  const itemBlock = (item: JarvisTaskItem, w: number, title = item.title): RenderElement[] => {
    const status = itemStatus(item)
    const running = itemRunning(item)
    const folded = isFolded(item, folds)
    const total = item.subtasks.length
    const head = entryRows(w, {
      status,
      // a partly done item idle between subtasks stands still
      look: taskLook(status, running, itemFresh(item, now)),
      title,
      done: item.subtasks.filter(s => s.status === 'completed').length,
      total,
      since: running ? itemStartedAt(item) : undefined,
      result: item.result,
      fold: total > 0 ? { id: item.id, folded } : undefined,
    })
    return [...head, ...indented(folded ? [] : item.subtasks.map(s => subtaskRow(s, w - TASK_INDENT)))]
  }

  // a topic of requests, or a request alone, as one raised tile; a topic of one request is
  // that request under the topic's title unless the model titled it
  const groupTile = (group: TaskGroup): RenderElement => {
    const { topic, items } = group
    const [only] = items
    if (only !== undefined && (topic === undefined || items.length === 1))
      return kit.tile(itemBlock(only, tileInner, topic !== undefined && only.titleBy !== 'model' ? topic.title : only.title))
    if (topic === undefined) return kit.tile([])
    const status = groupStatus(group)
    const running = items.some(itemRunning)
    const starts = items.map(itemStartedAt).filter(t => t !== undefined)
    const folded = topicFolded(group, folds)
    const head = entryRows(tileInner, {
      status,
      look: taskLook(status, running, status === 'completed' && items.some(i => itemFresh(i, now))),
      title: topic.title,
      done: items.filter(i => itemStatus(i) === 'completed').length,
      total: items.length,
      since: running && starts.length > 0 ? Math.min(...starts) : undefined,
      result: items.findLast(i => i.result !== undefined)?.result,
      fold: { id: topicKey(topic.id), folded },
    })
    return kit.tile([...head, ...indented(folded ? [] : items.flatMap(i => itemBlock(i, tileInner - TASK_INDENT)))])
  }

  const parts = boardGroups(board)
  const body = TASK_SECTIONS.filter(([key]) => parts[key].length > 0).map(([key, label]) => {
    const heading = kit.words(`${tr(label)} ${parts[key].length}`, DT.textSub, true)
    return kit.stack([heading, parts[key].map(groupTile)])
  })
  const accent = parts.running.length > 0 ? DT.orangeEdge : undefined
  return kit.card(kit.head('✅', tr('tab.tasks'), countsText(boardCounts(board))), board.items.length === 0 ? [kit.words(EMPTY_TEXT)] : body, accent)
}

// ---- 教訓 ----

// lessonRows' card padding (border and padding), added back so its lines fit this card's inside
const LESSON_CARD_PAD = 4

// the terminal theme's tones as the glass palette's
const LESSON_TONE: Record<string, string> = {
  [THEME.primary]: DT.text,
  [THEME.frame]: DT.textSub,
  [THEME.muted]: DT.textFaint,
  [THEME.accent]: DT.orange,
  [THEME.error]: DT.fail,
  [THEME.success]: DT.ok,
}

// The lessons: lessonRows' lines, as the terminal draws them, each press a Button after its line.
function lessonsPage(kit: Kit): RenderElement {
  const { ctx } = kit
  const act = ctx.lessonAct
  const segText = (s: Seg): RenderElement =>
    kit.text(s.t, { color: s.color === undefined ? DT.text : (LESSON_TONE[s.color] ?? s.color), bold: s.bold === true, wrap: 'truncate' })
  const lessons = ctx.lessons ?? { health: [], lessons: [], ledgerPath: '', session: ctx.sessionId }
  const body = lessonRows(lessons, kit.cardInner + LESSON_CARD_PAD).map(r =>
    kit.across([
      kit.across(r.segs.map(segText), { flexShrink: 1, overflow: 'hidden' }),
      r.acts.map(a => (act ? kit.press(`lesson-${a.op}-${a.key}`, () => act(a.op, a.key), segText(actSeg(a))) : segText(actSeg(a)))),
    ]),
  )
  return kit.card(kit.head(forDesktop(TAB_ICON.lessons), tr('tab.lessons')), body)
}

// The pages drawn here: the event log, the task board, the lessons, a subagent's and a role's page.
export const PAGES_A: Partial<Record<JarvisPage, (kit: Kit) => RenderElement>> = {
  log: logPage,
  tasks: tasksPage,
  lessons: lessonsPage,
  detail: detailPage,
  roleDetail: rolePage,
}

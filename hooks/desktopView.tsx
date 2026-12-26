import type { RenderElement } from 'claude-code'

import { HEALTH_TEXT, TABS } from './cockpit'
import type { Ctx } from './cockpit'
import { DESC_MIN, deskKit, fitColumns, oneLine } from './desktopKit'
import type { DesktopUi } from './desktopKit'
import { PAGES_A, eventsCard, phaseLook, shownPageA } from './desktopPagesA'
import { B_PAGES, drawPageB, tabOfB } from './desktopPagesB'
import { DT, GLASS, backdropSvg } from './desktopTheme'
import { BIG_ROWS, bigWidth } from './fleetChart'
import { t as tr } from './i18n'
import { ROLE_ICON, forDesktop } from './icons'
import { CHAIN_WARN, MAIN_ACTOR, ROLE_LABEL, THEME, elapsedMs, fmtDur, fmtK, fmtUsd, roleModels, roleOf, shareLabel, shortModel, tokenTotal, tokensOf, topTools } from './jarvis'
import type { Cockpit } from './jarvis'
import { POWER_METER_W, SUIT_CANVAS_COLS, SUIT_CANVAS_ROWS, crewDeployed, framePixels, standbyReadouts } from './suit'
import type { Readout } from './suit'
import { bigTextSvg, clamp01, reactorSvg, stackedBarSvg, suitSvg } from './svgArt'
import type { JarvisAgent, JarvisPage } from '../types'

export type { DesktopUi } from './desktopKit'

// Whether the native layout draws this page: not while the boot screen plays. Every other page
// keeps drawCockpit.
export const desktopPage = (page: JarvisPage, ctx: Pick<Ctx, 'boot'>): boolean =>
  ctx.boot === undefined && (page === 'now' || page === 'stats' || page in PAGES_A || B_PAGES.includes(page))

// a Markdown table cell: line breaks flattened, pipes and inline Markdown marks escaped
export const mdCell = (s: string): string => oneLine(s).replace(/[\\`*_[\]<>|~]/g, '\\$&')

const TONE: Partial<Record<Readout['tone'], string>> = { error: DT.fail, bright: DT.orangeBright, frame: DT.textSub }
const toneColor = (t: Readout['tone']): string => TONE[t] ?? DT.orange

const MODEL_COLORS = [DT.orange, DT.data, DT.ok, DT.blue]

export function drawDesktop(ui: DesktopUi, view: Cockpit, ctx: Ctx): RenderElement {
  const { Box, Markdown } = ui
  const kit = deskKit(ui, view, ctx)
  const { rows, inner, cardInner, wide, words, say, press, stack, wrapped, row, picture, pill, card, tile, head } = kit
  const shownPage = shownPageA(view, ctx)

  // the glow and dot grid as an in-flow strip under the title, never over it
  const live = view.running.length > 0
  const name = row([
    { node: words('⌜', DT.orange, true) },
    { node: words('J.A.R.V.I.S.', THEME.suitRed, true) },
    { node: words('⌝', DT.orange, true) },
    { node: picture(reactorSvg(live, GLASS), live ? tr('alt.reactorOn') : tr('alt.reactorOff'), 1, 1, live) },
  ])
  const health = words(HEALTH_TEXT[view.health], view.health === 'ok' ? DT.orange : DT.fail, true)
  const titleBar = kit.glass([
    kit.across([name, health], { justifyContent: 'space-between', alignItems: 'center' }),
    ui.Svg ? picture(backdropSvg(cardInner, 1), tr('alt.backdrop'), cardInner, 1) : null,
  ])

  // the tab a sub-page lights: the page it is opened from
  const fromStats = shownPage === 'roleDetail' || (shownPage === 'detail' && ctx.detailFrom === 'roleDetail')
  const lit = fromStats ? 'stats' : shownPage === 'detail' ? 'now' : (tabOfB(shownPage) ?? shownPage)
  const tabBar = wrapped(TABS.map(tab => pill(`tab-${tab.page}`, `${forDesktop(tab.icon)} ${tab.label}`, tab.page === lit, () => ctx.go(tab.page))))

  // a tile's width: its longest reading line (label, meter and value one cell apart) plus its padding and frame
  const readoutW = (x: Readout): number => (x.label === '' ? 0 : x.label.length + 1) + (x.meter ? POWER_METER_W + 1 : 0) + x.value.length
  const tileWidth = (lines: readonly Readout[]): number => Math.max(0, ...lines.map(readoutW)) + 4

  const readoutLine = (x: Readout): RenderElement => {
    const color = toneColor(x.tone)
    return row([
      x.label !== '' && { node: words(x.label) },
      x.meter !== undefined && { node: kit.meter(Math.round(clamp01(x.meter.pct) * POWER_METER_W), POWER_METER_W, color, `${x.label} ${x.value}`) },
      { node: words(x.value, color, true) },
    ])
  }

  // a row's columns in fixed widths, one cell apart; where the card is too narrow the model,
  // the tokens, the role, the time and last the description give way, so the row never
  // reaches past the card: MK-n and the phase stay
  const agentFit = fitColumns({ mk: 6, role: 12, model: 8, phase: 9, time: 6, tok: 6 }, ['model', 'tok', 'role', 'time'], cardInner)
  const agentRow = (a: JarvisAgent): RenderElement => {
    const { n, color } = kit.memberOf(a.id)
    const phase = phaseLook(a, view.now)
    const role = roleOf(a.type)
    return row([
      agentFit.col('mk', press(`agent-${a.id}`, () => ctx.open(a.id), words(`MK-${n}`, color, true)), { spill: true }),
      agentFit.col('role', say(`${ROLE_ICON[role]} ${ROLE_LABEL[role]}`, DT.text)),
      agentFit.col('model', say(shortModel(a.model))),
      agentFit.free >= DESC_MIN && { w: agentFit.rest, node: say(a.description, DT.text) },
      agentFit.col('phase', words(phase.word, phase.color, true), { spill: true }),
      agentFit.col('time', words(fmtDur(elapsedMs(a, view.now))), { end: true, spill: true }),
      agentFit.col('tok', words(fmtK(tokenTotal(tokensOf(a))), DT.textFaint), { end: true, spill: true }),
    ])
  }

  const nowPage = (): RenderElement => {
    const now = view.now
    const lastEv = view.events.at(-1)
    const done = view.finished.filter(a => a.status === 'done').length
    const r = standbyReadouts({
      quota: ctx.quota,
      crewCost: view.summary.cost,
      uptimeMs: ctx.startedAt === undefined ? undefined : now - ctx.startedAt,
      done,
      active: view.running.length,
      failed: view.finished.length - done,
      lastAgoMs: lastEv && now - (lastEv.ts + lastEv.ms),
    })
    const busy = view.inflight.some(f => f.actor === MAIN_ACTOR) || view.running.some(a => a.waiting !== true)
    const paused = ctx.suitPaused === true
    const crew = crewDeployed(now, ctx.deployedAt)
    const SUIT_GAP = 2
    const SUIT_MIN = 24
    const suitW = SUIT_CANVAS_COLS + 4
    const tileW = Math.max(tileWidth(r.left), tileWidth(r.right))
    // the suit row by the room it needs: tile | suit | tile, else suit | the two tiles stacked (the suit shrunk to fit), else all stacked
    const suitLayout: 'three' | 'pair' | 'stack' =
      cardInner >= tileW * 2 + suitW + SUIT_GAP * 2 ? 'three' : cardInner >= SUIT_MIN + SUIT_GAP + tileW ? 'pair' : 'stack'
    const shownW = suitLayout === 'pair' ? Math.min(suitW, cardInner - SUIT_GAP - tileW) : suitW
    const shownH = Math.max(1, Math.round((SUIT_CANVAS_ROWS * shownW) / suitW))
    const suitPic = picture(
      suitSvg(framePixels(0, { busy, now, still: true }).px, { busy, crewFlash: crew, paused, sights: true }, GLASS),
      'MARK XLII',
      shownW,
      shownH,
      !paused,
    )
    const leftTile = tile(r.left.map(readoutLine))
    const rightTile = tile(r.right.map(readoutLine))
    const suitRow = suitLayout === 'pair' ? [suitPic, stack([leftTile, rightTile])] : [leftTile, suitPic, rightTile]
    const mark = words(`MARK XLII · ${paused ? 'PAUSED' : busy ? 'ACTIVE' : 'STANDBY'}`, DT.orange, true)
    const suitCard = kit.glass(
      [
        <Box flexDirection={suitLayout === 'stack' ? 'column' : 'row'} gap={SUIT_GAP} alignItems="center">
          {suitRow}
        </Box>,
        ctx.toggleSuit ? press('suit-mark', ctx.toggleSuit, mark) : mark,
        words(crew ? '◆ CREW DEPLOYED' : live ? 'CREW DEPLOYED, SIR.' : 'ALL CREW DOCKED, SIR.', DT.orangeBright),
      ],
      { borderColor: DT.orange, paddingY: 1, gap: 1, alignItems: 'center' },
    )

    const agents = view.sections.flatMap(s => s.units.flatMap(u => (u.kind === 'agent' ? [u.agent] : u.agents)))
    const listCard = card(
      head('👥', tr('title.subagents'), tr('squad.desktopHead', { n: view.running.length, done })),
      agents.length === 0 ? [words(tr('squad.empty'))] : agents.slice(0, Math.max(3, rows - 30)).map(agentRow),
      live ? DT.orangeEdge : undefined,
    )

    // the in-flight and recent event cards: half the pane each when wide
    const room = wide ? Math.max(16, Math.floor((inner - 2) / 2) - 6) : cardInner

    // fixed columns within the card; where it is too narrow the time, then the tool give way,
    // leaving who and the description
    const fit = fitColumns({ who: 6, tool: 10, took: 6 }, ['took', 'tool'], room)
    const flights = view.inflight.slice(-5).map(f =>
      row([
        fit.col('who', say(kit.actorName(f.actor), DT.orange)),
        fit.col('tool', say(f.tool, DT.text, true)),
        { w: fit.rest, node: say(f.desc ?? '') },
        fit.col('took', say(fmtDur(now - f.startedAt)), { end: true }),
      ]),
    )
    const flightTop = head('⚙️', tr('title.inflight'), tr('inflight.count', { n: view.inflight.length }))
    const flightCard = card(flightTop, flights.length === 0 ? [words(tr('inflight.idle'))] : flights, undefined, true)

    const recent = view.events.slice(-6).reverse().map(ev => ({ kind: 'event', ev, outcome: ev.ok ? 'ok' : 'failed' }) as const)
    const recentTop = head('🕘', tr('title.recent'), tr('log.count', { n: view.events.length }))
    const recentCard = eventsCard(kit, recentTop, recent, tr('log.noCalls'), { plain: true, room })

    // the suit drawn still: no frames asked of the clock, the quota read as ever
    ctx.onStandby?.(true, undefined)
    return stack([
      suitCard,
      listCard,
      <Box flexDirection={wide ? 'row' : 'column'} gap={wide ? 2 : 1}>
        {flightCard}
        {recentCard}
      </Box>,
    ])
  }

  const statsPage = (): RenderElement => {
    const m = view.main
    const total = m.ok + m.fail
    const rate = total === 0 ? undefined : Math.round((m.ok / total) * 100)
    const rateText = rate === undefined ? '--' : `${rate}%`
    const rateColor = rate === undefined ? DT.textFaint : rate >= 90 ? DT.orange : rate >= 70 ? DT.orangeBright : DT.fail
    const chainColor = m.chain >= CHAIN_WARN ? DT.fail : DT.orange
    const chain = `${m.chain}/${CHAIN_WARN}`
    const chainMeter = kit.meter(Math.min(m.chain, CHAIN_WARN), CHAIN_WARN, chainColor, `CHAIN ${chain}`)
    const top = topTools(m.toolCounts, 1)[0]
    const tiles = [
      [words('SUCCESS RATE'), picture(bigTextSvg(rateText, rateColor), `SUCCESS RATE ${rateText}`, bigWidth(rateText), BIG_ROWS)],
      [words(`OK   ${m.ok}`), words(`FAIL ${m.fail}`, m.fail > 0 ? DT.fail : DT.textSub)],
      [words('CHAIN'), row([{ node: chainMeter }, { node: words(chain, chainColor, true) }])],
      [words(`TOP  ${top ? `${top.tool} ${top.count}` : '--'}`), say(`LAST ${m.lastTool === '' ? '--' : `${m.lastTool} ${m.lastDesc}`}`, DT.text)],
    ]
    const mainTop = head('💻', 'MAIN LINE', `${shortModel(m.model)} · ${m.isRunning ? tr('main.working') : tr('main.idle')}`)
    const mainCard = card(mainTop, [wrapped(tiles.map(tile))])

    const counts = view.dispatch.map(d => d.running + d.done + d.failed)
    const dmax = Math.max(1, ...counts)
    const models = roleModels(kit.listed())
    // as the subagent rows: where the card is too narrow the model gives way, then the bar, then
    // the name is cut, so the row never reaches past the card
    const DCOL = { name: 14, model: 8, count: 4 }
    const BAR_MIN = 6
    const fit = fitColumns(DCOL, ['model'], cardInner, BAR_MIN)
    const nameW = Math.min(DCOL.name, cardInner - DCOL.count - 1)
    const dispatchRows = view.dispatch.flatMap((d, i) => {
      const n = counts[i] ?? 0
      if (n === 0 && (d.role === 'workflow' || d.role === 'other')) return []
      const count = kit.text(String(n), { color: n > 0 ? DT.text : DT.textFaint, bold: n > 0 })
      return [
        row([
          { w: nameW, node: press(`role-${d.role}`, () => ctx.openRole?.(d.role), say(`${ROLE_ICON[d.role]} ${d.label}`, DT.orange, true)) },
          fit.col('model', say(models.get(d.role)?.label ?? '')),
          fit.free >= 1 && { node: kit.bar(fit.free, n / dmax, d.failed, `${d.label} ${n}`) },
          fit.col('count', count, { end: true, spill: true }),
        ]),
      ]
    })
    const dispatchCard = card(head('📨', 'DISPATCH', tr('stats.dispatches', { n: counts.reduce((sum, n) => sum + n, 0) })), dispatchRows)

    const s = view.summary
    const saved = s.savedPct === undefined ? undefined : `${Math.round(s.savedPct)}%`
    const tableRows = view.models.map(x => `| ${mdCell(x.label)} | ${shareLabel(x.share)} | ${x.count} |`)
    const table = [tr('stats.modelTable'), '|---|---:|---:|', ...tableRows].join('\n')
    const shares = view.models.map((x, i) => ({ share: x.share, color: MODEL_COLORS[i % MODEL_COLORS.length] ?? DT.orange }))
    const modelsCard = card(head('🧠', 'MODELS', saved && `SAVED ${saved}`), [
      picture(stackedBarSvg(cardInner, shares, GLASS), 'MODELS', cardInner, 1),
      view.models.length === 0 ? words(tr('stats.noModelUsage')) : Markdown ? <Markdown key="models-table" text={table} /> : words(table, DT.text),
      words(`SAVED ${saved ?? '--'}  ≈${fmtUsd(s.cost)} vs Opus ${fmtUsd(s.opusCost)}`, DT.orange),
    ])

    return stack([mainCard, dispatchCard, modelsCard])
  }

  const drawA = PAGES_A[shownPage]
  const page = shownPage === 'now' ? nowPage() : drawA ? drawA(kit) : B_PAGES.includes(shownPage) ? drawPageB(kit) : statsPage()
  if (shownPage !== 'now') ctx.onStandby?.(false)

  return stack([titleBar, tabBar, page], { backgroundColor: DT.bg, minHeight: rows, paddingX: 2, paddingY: 1, gap: 1 })
}

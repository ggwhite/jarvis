import type { BoxProps, ElementConstructor, MarkdownProps, RenderChildren, RenderElement, TextProps } from 'claude-code'

import type { Ctx, Ui } from './cockpit'
import { DT, GLASS } from './desktopTheme'
import { MAIN_ACTOR, MAIN_SOURCE } from './jarvis'
import type { Cockpit } from './jarvis'
import { cellPx, meterSvg, rampBarSvg, rowPx, svgSafe } from './svgArt'

export type DesktopUi = Ui & { Markdown?: ElementConstructor<MarkdownProps> }

// The most rows a page is drawn for, whatever the room says.
const MAX_ROWS = 500

// The least a row's flexible column keeps before a column gives way.
export const DESC_MIN = 8

// A row's column: `w` cells wide, or as wide as what it holds without one; `end` sets it at the
// right; `spill` lets what it holds reach past it.
export type Col = { w?: number; node: RenderElement; end?: boolean; spill?: boolean }

// Which of `widths` a row of `room` cells keeps, dropping `drop` in order until the flexible
// column has `least`: every column one cell apart. `free` is what is left for the flexible
// column, `rest` the same but at least a cell; `col` is a kept column of the row, or false.
export function fitColumns<W extends Readonly<Record<string, number>>>(widths: W, drop: readonly (keyof W & string)[], room: number, least = DESC_MIN) {
  const shown = new Set(Object.keys(widths) as (keyof W & string)[])
  const free = () => room - [...shown].reduce((sum, k) => sum + (widths[k] ?? 0) + 1, 0)
  for (const k of drop) if (free() < least) shown.delete(k)
  const on = (k: keyof W & string): boolean => shown.has(k)
  const col = (k: keyof W & string, node: RenderElement, look: Pick<Col, 'end' | 'spill'> = {}): Col | false => on(k) && { w: widths[k], node, ...look }
  return { on, col, free: free(), rest: Math.max(1, free()) }
}

export const oneLine = (s: string): string => s.replace(/\r\n?|\n/g, ' ')

// What the native layout's pages are drawn with: the elements, the room and the pieces they share.
export type Kit = ReturnType<typeof deskKit>

export function deskKit(ui: DesktopUi, view: Cockpit, ctx: Ctx) {
  const { Box, Text, Button, Svg } = ui
  const rows = Number.isFinite(ctx.rows) && ctx.rows > 0 ? Math.min(ctx.rows, MAX_ROWS) : 40
  // the pane less its padding, and a card's inside less its frame and padding
  const inner = Math.max(20, ctx.cols - 4)
  const cardInner = Math.max(16, inner - 6)
  const wide = ctx.cols >= 90

  const text = (t: string, props: TextProps): RenderElement => <Text {...props}>{t}</Text>
  // words in a color, uncut; `say` the same cut at their column's end, `sayStart` at its start
  const words = (t: string, color: string = DT.textSub, bold = false, wrap?: TextProps['wrap']): RenderElement =>
    text(t, { color, ...(bold ? { bold } : {}), ...(wrap ? { wrap } : {}) })
  const say = (t: string, color?: string, bold?: boolean): RenderElement => words(t, color, bold, 'truncate')
  const sayStart = (t: string, color: string = DT.text, bold?: boolean): RenderElement => words(t, color, bold, 'truncate-start')
  const press = (key: string, onPress: () => void, body: RenderElement): RenderElement => (
    <Button key={key} plain onPress={onPress}>
      {body}
    </Button>
  )

  const stack = (body: readonly RenderChildren[], props: BoxProps = { gap: 1 }): RenderElement => (
    <Box flexDirection="column" {...props}>
      {body}
    </Box>
  )
  const across = (body: readonly RenderChildren[], props: BoxProps = { gap: 1 }): RenderElement => (
    <Box flexDirection="row" {...props}>
      {body}
    </Box>
  )
  const wrapped = (body: readonly RenderChildren[], props: BoxProps = {}): RenderElement => across(body, { gap: 1, flexWrap: 'wrap', ...props })
  // a row of columns one cell apart; the caller keeps their sum within the card
  const cell = (c: Col): RenderElement =>
    c.w === undefined ? (
      c.node
    ) : (
      <Box width={c.w} flexShrink={0} {...(c.spill ? {} : { overflow: 'hidden' })} {...(c.end ? { justifyContent: 'flex-end' } : {})}>
        {c.node}
      </Box>
    )
  const row = (cols: readonly (Col | false)[]): RenderElement =>
    across(cols.filter((c): c is Col => c !== false && (c.w ?? 1) > 0).map(cell), { gap: 1, alignItems: 'center' })

  // a picture in whole cells and rows, or its words where it cannot go
  const picture = (source: string, alt: string, w: number, tall: number, animated = false): RenderElement =>
    Svg && svgSafe(source) ? (
      <Svg source={source} alt={alt} width={cellPx(w)} height={rowPx(tall)} {...(animated ? { isInteractive: true } : {})} />
    ) : (
      words(alt)
    )
  const meter = (lit: number, w: number, color: string, alt: string): RenderElement => picture(meterSvg(lit, w, color, GLASS), alt, w, 1)
  // a bar of `share`, its end red when some failed
  const bar = (w: number, share: number, failed: number, alt: string): RenderElement =>
    picture(rampBarSvg(w, share, [DT.orangeBright, DT.orange, ...(failed > 0 ? [DT.fail] : [])], GLASS), alt, w, 1)

  // an orange glass pill: a round box round a frameless button; lit for the current or main one
  const pill = (key: string, label: string, solid: boolean, onPress: () => void): RenderElement => (
    <Box borderStyle="round" borderColor={solid ? DT.orange : DT.orangeLine} backgroundColor={solid ? DT.orangeFill : DT.pillBg} paddingX={1}>
      {press(key, onPress, text(label, { color: solid ? DT.orangeBright : DT.orange, bold: solid }))}
    </Box>
  )

  // translucent white on the dark page in a faint white round frame
  const glass = (body: readonly RenderChildren[], props: BoxProps = {}): RenderElement =>
    stack(body, { backgroundColor: DT.glass, borderStyle: 'round', borderColor: DT.glassBorder, paddingX: 2, ...props })
  // a glass card, padded and spaced inside
  const card = (top: RenderElement, body: readonly RenderElement[], accent: string = DT.glassBorder, grow = false): RenderElement =>
    glass([top, body], { borderColor: accent, paddingY: 1, gap: 1, ...(grow ? { flexGrow: 1, flexShrink: 1 } : {}) })
  // a raised tile inside a card
  const tile = (body: readonly RenderElement[]): RenderElement => glass(body, { backgroundColor: DT.glassRaised, paddingX: 1 })
  // a card's top line: its title, and words at the right
  const head = (icon: string, title: string, right?: string): RenderElement =>
    across([words(`${icon} ${title}`, DT.orange, true), right !== undefined && words(right)], { justifyContent: 'space-between' })

  const memberOf = (id: string) => view.roster.get(id) ?? { n: 0, color: DT.orange }
  const actorName = (actor: string): string => (actor === MAIN_ACTOR ? MAIN_SOURCE : `MK-${view.roster.get(actor)?.n ?? '?'}`)
  // every listed subagent, read only by the pages that draw them
  const listed = () => [...view.running, ...view.stale, ...view.finished]

  const pane = { ui, view, ctx, rows, inner, cardInner, wide, listed, memberOf, actorName }
  return { ...pane, text, words, say, sayStart, press, stack, across, wrapped, cell, row, picture, meter, bar, pill, glass, card, tile, head }
}

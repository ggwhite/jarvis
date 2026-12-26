import { BIG_ROWS, BURN_RAMP, GAUGE_RAMP, bigPixels, bigWidth, clamp01, pick } from './fleetChart'
import type { Overlay, Pixels, RingSpec, StackPart } from './fleetChart'
import { THEME } from './jarvis'

// The tones a picture's quiet parts take: the track and unlit cells, the sights' frame, the
// scan line, the reactor's core. DARK is the terminal's and the cell-grid Desktop's; the
// native Desktop layout passes its dark-glass one.
export type Palette = { muted: string; frame: string; bright: string; accent: string }
export const DARK: Palette = { muted: THEME.muted, frame: THEME.frame, bright: THEME.bright, accent: THEME.accent }

// One cell of the Desktop pane in CSS px, measured with svgprobe on 2026-10-15: bodyColumns
// 49 over 392pt, rows 19pt apart.
export const CELL_PX_W = 8
export const CELL_PX_H = 19
// The most an Svg's source may hold.
export const SVG_MAX = 131072

const whole = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0)

export const cellPx = (cells: number): number => whole(cells) * CELL_PX_W
export const rowPx = (rows: number): number => whole(rows) * CELL_PX_H

// a number as an attribute: two decimals at most, 0 for what is not finite
export const num = (x: number): string => (Number.isFinite(x) ? String(Math.round(x * 100) / 100) : '0')

export const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export { clamp01 }

// A whole document `cols` cells wide and `rows` rows tall, in CSS px.
export function svgDoc(cols: number, rows: number, body: string): string {
  const w = cellPx(cols)
  const h = rowPx(rows)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${body}</svg>`
}

const FORBIDDEN = /<script|\son[a-z]+\s*=|javascript:|@import|(?:href|src)\s*=\s*["']?(?:https?:)?\/\//i
const PRIVATE_USE = /[\uE000-\uF8FF]/

// Whether a source may go to the surface: a whole svg within SVG_MAX, no script, no handler,
// no outside resource, no Nerd Font glyph.
export function svgSafe(source: string): boolean {
  return source.length <= SVG_MAX && source.startsWith('<svg') && !FORBIDDEN.test(source) && !PRIVATE_USE.test(source)
}

// where a one-row bar's track and fill sit in its row
export const BAR_Y = 5
export const BAR_H = CELL_PX_H - 2 * BAR_Y

// `total` cells of meter, the first `lit` in `color`, the rest muted: what `▰▱` draw.
export function meterSvg(lit: number, total: number, color: string, pal: Palette = DARK): string {
  const n = whole(total)
  const k = Math.min(n, whole(lit))
  let body = ''
  for (let i = 0; i < n; i += 1) {
    body += `<rect x="${i * CELL_PX_W + 1}" y="${BAR_Y}" width="${CELL_PX_W - 2}" height="${BAR_H}" rx="1.5" fill="${i < k ? color : pal.muted}"/>`
  }
  return svgDoc(n, 1, body)
}

// A gradient across the fill's own box, `colors` evenly from its start to its end.
const gradient = (id: string, colors: readonly string[], pal: Palette): string => {
  const cs = colors.length === 0 ? [pal.frame] : colors
  const stops = cs.map((c, i) => `<stop offset="${num(cs.length > 1 ? i / (cs.length - 1) : 0)}" stop-color="${c}"/>`).join('')
  return `<linearGradient id="${id}" x1="0" x2="1" y1="0" y2="0">${stops}</linearGradient>`
}

const track = (w: number, pal: Palette): string => `<rect x="0" y="${BAR_Y}" width="${w}" height="${BAR_H}" rx="2" fill="${pal.muted}"/>`

// A bar `width` cells long filled to `pct`, the fill shaded along `colors`; the rest a muted track.
export function rampBarSvg(width: number, pct: number, colors: readonly string[], pal: Palette = DARK): string {
  const n = whole(width)
  const w = cellPx(n)
  const fill = w * clamp01(pct)
  const id = `g-${colors.join('').replace(/[^0-9a-zA-Z]/g, '')}`
  const bar =
    fill > 0
      ? `<defs>${gradient(id, colors, pal)}</defs><rect class="fill" x="0" y="${BAR_Y}" width="${num(fill)}" height="${BAR_H}" rx="2" fill="url(#${id})"/>`
      : ''
  return svgDoc(n, 1, track(w, pal) + bar)
}

// The arc reactor as a bar: dark gold to warm white, red when depleted.
export function gaugeBarSvg(width: number, pct: number, depleted: boolean): string {
  return rampBarSvg(width, pct, depleted ? [THEME.error] : GAUGE_RAMP)
}

// One bar the width, its parts side by side by share in their colors; nothing to show, a
// muted track.
export function stackedBarSvg(width: number, parts: readonly StackPart[], pal: Palette = DARK): string {
  const n = whole(width)
  const w = cellPx(n)
  const live = parts.filter(p => Number.isFinite(p.share) && p.share > 0)
  const total = live.reduce((s, p) => s + p.share, 0)
  if (total <= 0) return svgDoc(n, 1, track(w, pal))
  let x = 0
  const body = live
    .map(p => {
      const pw = (p.share / total) * w
      const r = `<rect class="part" x="${num(x)}" y="${BAR_Y}" width="${num(pw)}" height="${BAR_H}" fill="${p.color}"/>`
      x += pw
      return r
    })
    .join('')
  return svgDoc(n, 1, body)
}

// `vals` as a line `width` cells long, scaled to `top` when given (a value past it drawn at
// the top), else to its own highest; one value a flat line, none a muted floor.
export function sparkSvg(vals: readonly number[], width: number, top: number | undefined, color: string, pal: Palette = DARK): string {
  const n = whole(width)
  const w = cellPx(n)
  const pad = 3
  const floor = CELL_PX_H - pad
  const vs = vals.map(v => (Number.isFinite(v) ? Math.max(0, v) : 0))
  if (vs.length === 0 || w === 0) {
    return svgDoc(n, 1, `<line x1="0" y1="${floor}" x2="${w}" y2="${floor}" stroke="${pal.muted}" stroke-width="1"/>`)
  }
  const max = top !== undefined && Number.isFinite(top) && top > 0 ? top : Math.max(0, ...vs)
  const ys = vs.map(v => floor - (max > 0 ? Math.min(1, v / max) : 0) * (CELL_PX_H - 2 * pad))
  const first = ys[0] ?? floor
  const pts = vs.length === 1 ? [`0,${num(first)}`, `${w},${num(first)}`] : ys.map((y, i) => `${num((i * w) / (vs.length - 1))},${num(y)}`)
  return svgDoc(
    n,
    1,
    `<polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>`,
  )
}

// Pixels two to a row of cells, CELL_PX_W wide and half a row tall, from (`x0`, `y0`); a run
// of one color in a row is one rect. `keep` leaves out the colors it says no to.
export function pixelRects(px: Pixels, x0 = 0, y0 = 0, keep?: (color: string) => boolean): string {
  const pw = CELL_PX_W
  const ph = CELL_PX_H / 2
  let out = ''
  px.forEach((row, y) => {
    let x = 0
    while (x < row.length) {
      const c = row[x]
      if (c === undefined || (keep && !keep(c))) {
        x += 1
        continue
      }
      let end = x + 1
      while (end < row.length && row[end] === c) end += 1
      out += `<rect x="${num(x0 + x * pw)}" y="${num(y0 + y * ph)}" width="${num((end - x) * pw)}" height="${num(ph)}" fill="${c}" shape-rendering="crispEdges"/>`
      x = end
    }
  })
  return out
}

// `busy` quickens the breath, `crewFlash` the eyes; `paused` and `still` hold every motion;
// `sights` a blank cell and a corner either side, as the standby suit stands in.
export type SuitLook = { busy?: boolean; crewFlash?: boolean; paused?: boolean; still?: boolean; sights?: boolean }

// the sights' four corners round a `w` by `h` picture
const corners = (w: number, h: number, pal: Palette): string => {
  const a = 8
  const i = 2
  const d = [
    `M${i} ${i + a}V${i}H${i + a}`,
    `M${w - i - a} ${i}H${w - i}V${i + a}`,
    `M${i} ${h - i - a}V${h - i}H${i + a}`,
    `M${w - i - a} ${h - i}H${w - i}V${h - i - a}`,
  ]
  return `<path d="${d.join('')}" fill="none" stroke="${pal.frame}" stroke-width="1.5"/>`
}

// the held suit's picture drawn last: every redraw asks for it again
let lastSuit: { px: Pixels; look: string; source: string } | undefined

// The suit as one picture: its breath, its eyes' glow and the scan line its own animations,
// so nothing but the look decides the source.
export function suitSvg(px: Pixels, look: SuitLook, pal: Palette = DARK): string {
  const key = JSON.stringify([look, pal])
  if (lastSuit?.px === px && lastSuit.look === key) return lastSuit.source
  const cols = Math.max(0, ...px.map(r => r.length))
  const rows = Math.ceil(px.length / 2)
  const pad = look.sights ? 2 : 0
  const w = cellPx(cols + 2 * pad)
  const h = rowPx(rows)
  const x0 = cellPx(pad)
  const glows = (c: string) => c === THEME.accent
  const moving = look.still !== true && look.paused !== true
  const breath = moving
    ? `<animateTransform attributeName="transform" type="translate" values="0 0;0 2;0 0" dur="${look.busy ? '1.5s' : '3s'}" repeatCount="indefinite"/>`
    : ''
  const glow = moving
    ? `<animate attributeName="opacity" values="1;0.35;1" dur="${look.crewFlash ? '0.3s' : '2s'}" repeatCount="indefinite"/>`
    : ''
  const scan =
    moving && h > CELL_PX_H
      ? `<rect class="scan" x="${x0}" y="0" width="${cellPx(cols)}" height="${CELL_PX_H}" fill="${pal.bright}" opacity="0.18"><animate attributeName="y" values="0;${h - CELL_PX_H};0" dur="2s" repeatCount="indefinite"/></rect>`
      : ''
  const body = `<g>${breath}${pixelRects(px, x0, 0, c => !glows(c))}<g>${glow}${pixelRects(px, x0, 0, glows)}</g></g>`
  const source = svgDoc(cols + 2 * pad, rows, `${look.sights ? corners(w, h, pal) : ''}${body}${scan}`)
  lastSuit = { px, look: key, source }
  return source
}

// The arc reactor beside the title, a cell: an ice-blue core pulsing while a squad member
// runs, a dark one at rest.
export function reactorSvg(live: boolean, pal: Palette = DARK): string {
  const cx = CELL_PX_W / 2
  const cy = num(CELL_PX_H / 2)
  if (!live) return svgDoc(1, 1, `<circle cx="${cx}" cy="${cy}" r="3" fill="${pal.muted}"/>`)
  return svgDoc(
    1,
    1,
    `<circle cx="${cx}" cy="${cy}" r="3.5" fill="${pal.accent}"><animate attributeName="r" values="2;3.8;2" dur="1.2s" repeatCount="indefinite"/><animate attributeName="opacity" values="0.6;1;0.6" dur="1.2s" repeatCount="indefinite"/></circle>`,
  )
}

// `text` in the pixel font, one color, BIG_ROWS rows tall.
export function bigTextSvg(text: string, color: string): string {
  return svgDoc(bigWidth(text), BIG_ROWS, pixelRects(bigPixels(text, color)))
}

const MONO = 'ui-monospace,Menlo,monospace'
// how far down its row a text's baseline sits
const BASELINE = CELL_PX_H * 0.72

// A ring lit clockwise from twelve o'clock as far as `pct` (red when depleted), the rest a
// muted track; `labels` centered on their rows. `box`: a larger canvas, the ring at its top
// center (a big gauge with its foot under it).
export function ringSvg(spec: RingSpec, pct: number, depleted: boolean, labels: readonly Overlay[], box?: { cols: number; rows: number }, pal: Palette = DARK): string {
  const ringCols = whole(spec.w)
  const ringRows = Math.ceil(whole(spec.h) / 2)
  const cols = box ? Math.max(whole(box.cols), ringCols) : ringCols
  const rows = box ? Math.max(whole(box.rows), ringRows) : ringRows
  const cx = cellPx(cols) / 2
  const cy = rowPx(ringRows) / 2
  const half = Math.min(cellPx(ringCols), rowPx(ringRows)) / 2
  const k = spec.w > 0 ? half / (spec.w / 2) : 0
  const r = ((spec.rOut + spec.rIn) / 2) * k
  const sw = Math.max(1, (spec.rOut - spec.rIn) * k)
  const p = clamp01(pct)
  const len = 2 * Math.PI * r
  const color = depleted ? THEME.error : pick(GAUGE_RAMP, p)
  const at = `cx="${num(cx)}" cy="${num(cy)}" r="${num(r)}" fill="none" stroke-width="${num(sw)}"`
  const trackRing = `<circle ${at} stroke="${pal.muted}"/>`
  const arc = p > 0 ? `<circle class="arc" ${at} stroke="${color}" stroke-dasharray="${num(len * p)} ${num(len)}" transform="rotate(-90 ${num(cx)} ${num(cy)})"/>` : ''
  const words = labels
    .map(
      l =>
        `<text x="${num(cx)}" y="${num(rowPx(l.row) + BASELINE)}" text-anchor="middle" font-family="${MONO}" font-size="13" fill="${l.color}"${l.bold ? ' font-weight="bold"' : ''}>${esc(l.text)}</text>`,
    )
    .join('')
  return svgDoc(cols, rows, trackRing + arc + words)
}

// Today's tokens by hour as bars `rows` rows tall and `width` cells wide, heat by height, the
// hour now bright, an hour of nothing a muted floor; then the axis with its ticks and the hour
// now marked, then the tick hours: `rows + 2` rows in all.
export function burnSvg(hours: readonly number[], width: number, rows: number, nowHour: number, ticks: readonly number[], pal: Palette = DARK): string {
  const n = whole(width)
  const R = whole(rows)
  const w = cellPx(n)
  const h = rowPx(R)
  const vs = Array.from({ length: 24 }, (_, i) => {
    const v = hours[i] ?? 0
    return Number.isFinite(v) && v > 0 ? v : 0
  })
  const max = Math.max(0, ...vs)
  const per = w / 24
  const gap = per >= 6 ? 1.5 : 0.5
  const bw = Math.max(0, per - gap)
  let body = ''
  vs.forEach((v, i) => {
    const bh = v > 0 ? Math.max(2, (v / max) * h) : 2
    const color = i === nowHour ? pal.bright : v > 0 ? pick(BURN_RAMP, v / max) : pal.muted
    body += `<rect class="${v > 0 ? 'bar' : 'floor'}" x="${num(i * per)}" y="${num(h - bh)}" width="${num(bw)}" height="${num(bh)}" fill="${color}"/>`
  })
  const axisY = h + CELL_PX_H / 2
  body += `<line x1="0" y1="${num(axisY)}" x2="${w}" y2="${num(axisY)}" stroke="${pal.muted}" stroke-width="1"/>`
  for (const t of ticks) {
    const x = t * per
    if (!Number.isFinite(x) || x >= w) continue
    body += `<line x1="${num(x)}" y1="${num(axisY - 3)}" x2="${num(x)}" y2="${num(axisY + 3)}" stroke="${pal.muted}" stroke-width="1"/>`
    body += `<text x="${num(x)}" y="${num(h + CELL_PX_H + BASELINE)}" font-family="${MONO}" font-size="11" fill="${pal.frame}">${String(t).padStart(2, '0')}</text>`
  }
  if (Number.isInteger(nowHour) && nowHour >= 0 && nowHour < 24 && w > 0) {
    const nx = nowHour * per + bw / 2
    body += `<path class="now" d="M${num(nx - 4)} ${num(axisY + 6)}L${num(nx)} ${num(axisY)}L${num(nx + 4)} ${num(axisY + 6)}Z" fill="${pal.bright}"/>`
  }
  return svgDoc(n, R + 2, body)
}

// Box-drawing glyphs by the arms they reach from the cell's middle: left, right, up, down.
const ARMS = ['lr', 'ud', 'rd', 'ld', 'ru', 'lu', 'rud', 'lud', 'lrd', 'lru', 'lrud', 'l', 'u', 'r', 'd']
const armsOf = (glyphs: string): Record<string, string> => Object.fromEntries([...glyphs].map((ch, i) => [ch, ARMS[i] ?? '']))
const LIGHT_ARMS = armsOf('─│┌┐└┘├┤┬┴┼╴╵╶╷')
const HEAVY_ARMS = armsOf('━┃┏┓┗┛┣┫┳┻╋╸╹╺╻')
// dashed: across then down, each 2, 3 and 4 dashes in a cell, each light then heavy
const DASHED = '╌╍┄┅┈┉╎╏┆┇┊┋'
const ROUNDED = '╭╮╰╯'
// double lines, double and mixed corners and tees: each arm's stroke, left right up down, '-' none
const DOUBLE_ARMS: Record<string, string> = {
  '═': 'dd--', '║': '--dd',
  '╔': '-d-d', '╗': 'd--d', '╚': '-dd-', '╝': 'd-d-', '╠': '-ddd', '╣': 'd-dd', '╦': 'dd-d', '╩': 'ddd-', '╬': 'dddd',
  '╒': '-d-s', '╓': '-s-d', '╕': 'd--s', '╖': 's--d', '╘': '-ds-', '╙': '-sd-', '╛': 'd-s-', '╜': 's-d-',
  '╞': '-dss', '╟': '-sdd', '╡': 'd-ss', '╢': 's-dd', '╤': 'dd-s', '╥': 'ss-d', '╧': 'dds-', '╨': 'ssd-', '╪': 'ddss', '╫': 'ssdd',
}
const DOUBLE_GAP = 2
const RULE_LIGHT = 1.5
const RULE_HEAVY = 3
const RULE_R = 4
// the rules already drawn: a page asks for the same few on every redraw
const RULES = new Map<string, string>()
const RULES_MAX = 256

// A run of box-drawing glyphs and spaces drawn cell by cell, `color` its ink, so the lines
// meet and take exactly their cells; '' when a glyph is not one it can draw.
export function ruleSvg(text: string, color: string): string {
  const key = `${color} ${text}`
  const known = RULES.get(key)
  if (known !== undefined) return known
  if (RULES.size >= RULES_MAX) RULES.clear()
  const source = drawRule(text, color)
  RULES.set(key, source)
  return source
}

function drawRule(text: string, color: string): string {
  const chars = [...text]
  const W = CELL_PX_W
  const H = CELL_PX_H
  const cy = H / 2
  // straight light, straight heavy, rounded corners, dashed light, dashed heavy
  const d = { light: '', heavy: '', round: '', dashLight: '', dashHeavy: '' }
  const across = (y: number, from: number, to: number) => `M${num(from)} ${num(y)}H${num(to)}`
  const down = (x: number, from: number, to: number) => `M${num(x)} ${num(from)}V${num(to)}`
  const arms = (x: number, a: string): string => {
    const cx = x + W / 2
    const [l, r, u, dn] = [...'lrud'].map(c => a.includes(c))
    return (l || r ? across(cy, l ? x : cx, r ? x + W : cx) : '') + (u || dn ? down(cx, u ? 0 : cy, dn ? H : cy) : '')
  }
  // the strokes of a double or mixed glyph: a double arm two lines DOUBLE_GAP either side of
  // the middle, meeting the other arms' lines where they cross
  const doubled = (x: number, spec: string): string => {
    const [l, r, u, dn] = [...spec].map(c => (c === '-' ? '' : c)) as [string, string, string, string]
    const cx = x + W / 2
    const g = DOUBLE_GAP
    if (!spec.includes('s')) {
      // all double: each of the four lines broken where an arm leaves through it
      let out = ''
      for (const [y, gone] of [[cy - g, u], [cy + g, dn]] as const) {
        if (!l && !r) continue
        if (!gone) out += across(y, l ? x : cx - g, r ? x + W : cx + g)
        else out += (l ? across(y, x, cx - g) : '') + (r ? across(y, cx + g, x + W) : '')
      }
      for (const [xx, gone] of [[cx - g, l], [cx + g, r]] as const) {
        if (!u && !dn) continue
        if (!gone) out += down(xx, u ? 0 : cy - g, dn ? H : cy + g)
        else out += (u ? down(xx, 0, cy - g) : '') + (dn ? down(xx, cy + g, H) : '')
      }
      return out
    }
    if (l === 'd' || r === 'd') {
      const top = u ? 0 : l && r ? cy + g : cy - g
      const bottom = dn ? H : l && r ? cy - g : cy + g
      return across(cy - g, l ? x : cx, r ? x + W : cx) + across(cy + g, l ? x : cx, r ? x + W : cx) + down(cx, top, bottom)
    }
    const left = l ? x : u && dn ? cx + g : cx - g
    const right = r ? x + W : u && dn ? cx - g : cx + g
    return down(cx - g, u ? 0 : cy, dn ? H : cy) + down(cx + g, u ? 0 : cy, dn ? H : cy) + across(cy, left, right)
  }
  for (const [i, ch] of chars.entries()) {
    const x = i * W
    const cx = x + W / 2
    if (ch === ' ') continue
    const light = LIGHT_ARMS[ch]
    const heavy = HEAVY_ARMS[ch]
    const dbl = DOUBLE_ARMS[ch]
    const dash = DASHED.indexOf(ch)
    if (light !== undefined) d.light += arms(x, light)
    else if (heavy !== undefined) d.heavy += arms(x, heavy)
    else if (dbl !== undefined) d.light += doubled(x, dbl)
    else if (ROUNDED.includes(ch)) {
      const r = RULE_R
      // down to the cell's bottom edge, or up to its top
      const [edge, y, sweep] = ch === '╭' || ch === '╮' ? [H, num(cy + r), 1] : [0, num(cy - r), 0]
      d.round +=
        ch === '╭' || ch === '╰'
          ? `M${num(cx)} ${edge}V${y}A${r} ${r} 0 0 ${sweep} ${num(cx + r)} ${num(cy)}H${num(x + W)}`
          : `M${num(x)} ${num(cy)}H${num(cx - r)}A${r} ${r} 0 0 ${sweep} ${num(cx)} ${y}V${edge}`
    } else if (dash >= 0) {
      const len = dash < 6 ? W : H
      const step = len / (2 + (Math.floor(dash / 2) % 3))
      let out = ''
      for (let a = step / 4; a < len; a += step) {
        out += dash < 6 ? across(cy, x + a, x + a + step / 2) : down(cx, a, a + step / 2)
      }
      d[dash % 2 === 1 ? 'dashHeavy' : 'dashLight'] += out
    } else return ''
  }
  const path = (dd: string, width: number, extra: string): string =>
    dd === '' ? '' : `<path d="${dd}" fill="none" stroke="${esc(color)}" stroke-width="${width}"${extra}/>`
  const crisp = ' stroke-linecap="square" shape-rendering="crispEdges"'
  const body =
    path(d.light, RULE_LIGHT, crisp) +
    path(d.heavy, RULE_HEAVY, crisp) +
    path(d.round, RULE_LIGHT, ' stroke-linecap="square"') +
    path(d.dashLight, RULE_LIGHT, ' stroke-linecap="butt" shape-rendering="crispEdges"') +
    path(d.dashHeavy, RULE_HEAVY, ' stroke-linecap="butt" shape-rendering="crispEdges"')
  return svgDoc(chars.length, 1, body)
}

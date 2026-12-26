import type { FleetQuota } from '../types'
import { type Cell, type Pixels, mix, pixelsToCells } from './fleetChart'
import { THEME, cellWidth, fmtDur, fmtUsd } from './jarvis'

// The Mark XLII in miniature, 28 pixels tall, each row centered to 24: R the suit's red,
// G its gold, E the eyes and C the arc reactor in ice blue, W the glint, D the mouth plate.
export const SUIT_ART = [
  'RRRRRRRRRRRR',
  'RRRRRRRRRRRRRRRR',
  'RRRRRRRRRRRRRRRRRR',
  'RRRRRGGGGGGGGGGRRRRR',
  'RRRRGGGGGGGGGGGGRRRR',
  'RRRRGGGGGGGGGGGGGGRRRR',
  'RRRGGGGGGGGGGGGGGGGRRR',
  'RRRGGGGGGGGGGGGGGGGRRR',
  'RRRGEEEWEGGGGEWEEEGRRR',
  'RRRGGEEEEGGGGEEEEGGRRR',
  'RRRGGGGGGGGGGGGGGGGRRR',
  'RRRRGGGGGGGGGGGGGGRRRR',
  'RRRGGGGDDDDDDGGGGRRR',
  'RRRRGGGGGGGGGGGGRRRR',
  'RRRRRGGGGGGGGRRRRR',
  'RRRRRRRRRRRRRR',
  'RRRRRRRR',
  'RRRRRRRRRRRRRR',
  'RRRRRRCWWCRRRRRR',
  'GRRRRRCWWWWCRRRRRG',
  'GGRRRRRCWWCRRRRRGG',
  'CC.RRGGGCCGGGRR.CC',
  'RGGGGGGGGR',
  'RRRRRRRRRR',
  'RRRR..RRRR',
  'RRRRR..RRRRR',
  'RRRRR..RRRRR',
  '',
]

export const SUIT_COLS = 24
export const SUIT_ROWS = SUIT_ART.length / 2
// The standby suit's canvas, 32 by 32 pixels: 16 rows of 32 cells, the art 4 pixels in
// and 1 down.
export const SUIT_CANVAS_COLS = 32
export const SUIT_CANVAS_ROWS = 16
const CANVAS_PX = SUIT_CANVAS_ROWS * 2
const OX = 4
const OY = 1
// the canvas, a blank row and its two lines of text
export const SUIT_BLOCK_ROWS = SUIT_CANVAS_ROWS + 3

// A pixel's color by its code: the art's own, and those a pose sets.
// Y the eyes' glint; K the arc reactor's; A plain accent; H a palm; P a palm firing.
const PX_COLOR: Record<string, string> = {
  R: THEME.suitRed,
  G: THEME.suitGold,
  E: THEME.accent,
  C: THEME.accent,
  W: THEME.bright,
  D: THEME.muted,
  Y: THEME.bright,
  K: THEME.bright,
  A: THEME.accent,
  H: THEME.accent,
  P: THEME.bright,
}

const artLeft = (row: string): number => Math.floor((SUIT_COLS - row.length) / 2)

// the art never changes: drawn once, when first asked for
let artPixels: Pixels | undefined
let artCells: Cell[][] | undefined

// The suit's art as pixels, each row centered to SUIT_COLS: what suitCells draws as cells.
export function suitArtPixels(): Pixels {
  artPixels ??= SUIT_ART.map(r => [...r.padStart(artLeft(r) + r.length, '.').padEnd(SUIT_COLS, '.')].map(ch => PX_COLOR[ch]))
  return artPixels
}

// The suit as cells: two pixels to a cell, half blocks only, a cell of one color the top
// half over a background of the same.
export function suitCells(): Cell[][] {
  artCells ??= pixelsToCells(suitArtPixels(), true)
  return artCells
}

// A power readout's meter, in cells.
export const POWER_METER_W = 5
// The widest readout: `POWER 5H ▰▰▰▰▰ 100%`.
export const READOUT_MAX_W = cellWidth('POWER 5H') + 1 + POWER_METER_W + 1 + cellWidth('100%')
// The narrowest side the readouts stand in beside the suit.
export const READOUT_SIDE_MIN_W = 12
// From this many columns the readouts stand either side of the suit's sights, each in the
// first form that fits its side; below, under it.
export const SCAN_SIDE_MIN_COLS = SUIT_CANVAS_COLS + 4 + 2 * READOUT_SIDE_MIN_W
// The fewest cells a meter keeps beside the suit, or it goes.
const SIDE_METER_MIN_W = 3
// The rows the readouts take under the suit when they do not fit beside it.
export const SUIT_UNDER_ROWS = 4

// `short` is the label beside the suit when the full one does not fit: '' for none, left out
// for the full one.
export type Readout = { label: string; short?: string; value: string; tone: 'primary' | 'bright' | 'error' | 'frame'; meter?: { pct: number } }

// How long the session has been up, as the statusline writes it: `45s`, `12m`, `7h32m`, `1d3h`.
export function fmtUptime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h${m % 60}m`
  return `${Math.floor(h / 24)}d${h % 24}h`
}

// The cells a label, its space and a value take.
const bareW = (label: string, value: string): number => (label === '' ? 0 : cellWidth(label) + 1) + cellWidth(value)

// The meter's cells a readout keeps in `width`: it gives way a cell at a time, its label
// and value never; 0 drops the meter and its space.
export function readoutMeterW(r: Readout, width: number): number {
  return r.meter ? Math.max(0, Math.min(POWER_METER_W, width - bareW(r.label, r.value) - 1)) : 0
}

// The form a readout takes beside the suit in `width` cells, the first that fits: with a
// meter, the full label and a meter of 3 to 5 cells, the short label and one, the short label
// alone; without, the full label, then the short. Else the value alone, never cut.
export function sideReadout(r: Readout, width: number): { label: string; meterW: number } {
  const short = r.short ?? r.label
  for (const label of [r.label, short]) {
    const meterW = readoutMeterW({ ...r, label }, width)
    if (r.meter ? meterW >= SIDE_METER_MIN_W : bareW(label, r.value) <= width) return { label, meterW }
  }
  return { label: r.meter && bareW(short, r.value) <= width ? short : '', meterW: 0 }
}

const powerTone = (pct: number): Readout['tone'] => (pct >= 80 ? 'error' : pct >= 50 ? 'bright' : 'primary')

// The scan station's readouts: power, crew spend and uptime on the left; the crew's count
// and the last event's age on the right. No quota file, no power lines.
export function standbyReadouts(input: {
  quota?: FleetQuota
  crewCost: number
  uptimeMs?: number
  done: number
  active: number
  failed: number
  lastAgoMs?: number
}): { left: Readout[]; right: Readout[] } {
  const left: Readout[] = []
  for (const [name, w] of [['5H', input.quota?.fiveHour], ['7D', input.quota?.sevenDay]] as const) {
    if (w) left.push({ label: `POWER ${name}`, short: name, value: `${Math.round(w.usedPct)}%`, tone: powerTone(w.usedPct), meter: { pct: w.usedPct / 100 } })
  }
  left.push({ label: 'CREW', short: '', value: fmtUsd(input.crewCost), tone: 'primary' })
  left.push({ label: 'UPTIME', short: 'UP', value: input.uptimeMs === undefined ? '--' : fmtUptime(input.uptimeMs), tone: 'primary' })
  const right: Readout[] = [
    { label: 'CREW', short: '', value: `${input.done} DOCKED`, tone: 'primary' },
    { label: '', value: `${input.active} ACTIVE`, tone: input.active > 0 ? 'bright' : 'frame' },
    { label: '', value: `${input.failed} FAIL`, tone: input.failed > 0 ? 'error' : 'frame' },
    { label: 'LAST', value: input.lastAgoMs === undefined ? '--' : fmtDur(input.lastAgoMs), tone: 'frame' },
  ]
  return { left, right }
}

// ---- 待機動作 ----

export type Pose = 'STANDBY' | 'WAVE' | 'HOVER' | 'REPULSOR' | 'CHARGE'

// The standby suit's frame time, and how long each pose holds, in turn.
export const SUIT_TICK_MS = 250
export const STANDBY_MS = 6000
export const WAVE_MS = 3000
export const HOVER_MS = 4000
export const REPULSOR_MS = 3000
export const CHARGE_MS = 2000
// a minute without a stir the suit rests: STANDBY, no scan line, a frame a second
export const SUIT_REST_AFTER_MS = 60_000
export const SUIT_REST_TICK_MS = 1000
// the arc reactor's breath, and while the main loop has a call out
const BREATH_MS = 2000
const BREATH_BUSY_MS = 1000
const BLINK_MS = 3000
// a deployed crew member: the eyes and palms flash this many frames, the line shows this long
const CREW_FLASH_FRAMES = 2
export const CREW_SHOW_MS = 2000
// the scan line's pull toward bright, and the charge's last frame's
const SCAN_MIX = 0.35
const CHARGE_FLASH_MIX = 0.25
// the frames a charging palm takes from accent to bright
const CHARGE_RAMP_FRAMES = 4

// A pixel on the art's grid: its row, its column, and its code or a color of its own.
type Px = [number, number, string]

// the raised or outstretched right arm leaves these pixels
const inRightArm = (r: number, c: number) => r >= 19 && r <= 21 && c >= (r === 19 ? 20 : 19)

// The art's letters as codes: a glint is the eyes' or the reactor's, and in row 21 the ice
// blue is a palm at each side and plain accent in the middle.
const codeOf = (ch: string, r: number, c: number): string => {
  if (ch === 'W') return r < 15 ? 'Y' : 'K'
  if (ch === 'C' && r === 21) return c < 5 || c > 18 ? 'H' : 'A'
  return ch
}

// the suit at rest: its body, and its right arm
const BODY: Px[] = []
const RIGHT_ARM: Px[] = []
SUIT_ART.forEach((row, r) => {
  ;[...row].forEach((ch, i) => {
    const c = artLeft(row) + i
    if (ch !== '.') (inRightArm(r, c) ? RIGHT_ARM : BODY).push([r, c, codeOf(ch, r, c)])
  })
})

const WAVE_NEAR: Px[] = [
  [18, 20, 'G'], [18, 21, 'G'], [17, 21, 'R'], [17, 22, 'R'], [16, 22, 'R'], [16, 23, 'R'],
  [15, 23, 'R'], [15, 24, 'R'], [14, 23, 'R'], [14, 24, 'R'], [13, 23, 'G'], [13, 24, 'G'],
  [12, 23, 'G'], [12, 24, 'G'], [11, 23, 'R'], [11, 24, 'R'],
  [10, 23, 'H'], [10, 24, 'H'], [9, 23, 'H'], [9, 24, 'H'], [8, 23, 'H'], [8, 24, 'H'], [7, 24, 'H'],
]
const WAVE_FAR: Px[] = [
  [18, 20, 'G'], [18, 21, 'G'], [17, 21, 'R'], [17, 22, 'R'], [16, 22, 'R'], [16, 23, 'R'],
  [15, 23, 'R'], [15, 24, 'R'], [14, 24, 'R'], [14, 25, 'R'], [13, 24, 'G'], [13, 25, 'G'],
  [12, 25, 'G'], [12, 26, 'G'], [11, 25, 'R'], [11, 26, 'R'],
  [10, 26, 'H'], [10, 27, 'H'], [9, 26, 'H'], [9, 27, 'H'], [8, 26, 'H'], [8, 27, 'H'], [7, 27, 'H'],
]
const REPULSOR_ARM: Px[] = [
  [18, 20, 'G'], [18, 21, 'R'], [18, 22, 'R'], [19, 20, 'G'], [19, 21, 'R'], [19, 22, 'R'],
  [18, 23, 'P'], [19, 23, 'P'],
]
const FOOT_CENTERS = [8, 15]
// a ring of glow round each palm, where the suit is not
const PALM_GLOW: Px[] = [
  [20, 2, 'A'], [21, 2, 'A'], [22, 2, 'A'], [22, 3, 'A'], [22, 4, 'A'], [22, 5, 'A'], [21, 5, 'A'],
  [20, 21, 'A'], [21, 21, 'A'], [22, 21, 'A'], [22, 20, 'A'], [22, 19, 'A'], [22, 18, 'A'], [21, 18, 'A'],
]

const ticksOf = (ms: number) => Math.max(1, Math.round(ms / SUIT_TICK_MS))

// 0 to 1 and back over a phase of 0 to 1
const tri = (phase: number) => 1 - Math.abs(2 * phase - 1)

// A pose at its frame `t`: the codes it recolors, what it draws over the suit, whether that
// is in place of the right arm, how far it is moved down, and whether the whole suit is lit.
type Shot = { tint?: Record<string, string>; over?: Px[]; armless?: boolean; dy?: number; lit?: boolean }

// standing by `ms` into its breath, the eyes gold when `blink`
function standbyAt(ms: number, busy: boolean, blink: boolean): Shot {
  const breath = busy ? BREATH_BUSY_MS : BREATH_MS
  const reactor = mix(THEME.accent, THEME.bright, tri((ms % breath) / breath))
  return { tint: { C: reactor, K: reactor, ...(blink ? { E: THEME.suitGold, Y: THEME.suitGold } : {}) } }
}

function standby(t: number, busy: boolean): Shot {
  return standbyAt(t * SUIT_TICK_MS, busy, t % ticksOf(BLINK_MS) === ticksOf(BLINK_MS) - 1)
}

// at rest the breath and the blink go by the clock, a second at a time
function resting(now: number, busy: boolean): Shot {
  const n = Math.round(BLINK_MS / SUIT_REST_TICK_MS)
  return standbyAt(now, busy, Math.floor(now / SUIT_REST_TICK_MS) % n === n - 1)
}

function wave(t: number): Shot {
  return { armless: true, over: Math.floor(t / 2) % 2 === 0 ? WAVE_NEAR : WAVE_FAR }
}

function hover(t: number): Shot {
  const flame = [THEME.bright, THEME.accent, THEME.suitGold]
  const rows = [[-1, 0, 1], t % 2 === 1 ? [-1, 0, 1] : [0], [0]]
  const over = FOOT_CENTERS.flatMap(cx =>
    rows.flatMap((offs, i) => offs.map((d): Px => [27 + i, cx + d, flame[(i + t) % 3] ?? THEME.bright])),
  )
  return { over, dy: -(Math.floor(t / 2) % 2) }
}

function repulsor(t: number): Shot {
  const n = ticksOf(REPULSOR_MS)
  // the beam from the palm to the canvas's right edge, never past it
  const reach = SUIT_CANVAS_COLS - (OX + SUIT_COLS)
  const length = [1, 2][Math.floor((t * 4) / n)] ?? reach
  const edge = t === n - 1 ? THEME.bright : THEME.accent
  const beam = Array.from({ length }, (_, i) => SUIT_COLS + i).flatMap((c): Px[] => [
    [17, c, edge], [18, c, THEME.bright], [19, c, THEME.bright], [20, c, edge],
  ])
  return { armless: true, over: [...REPULSOR_ARM, ...beam] }
}

// the palms take CHARGE_RAMP_FRAMES to light, then glow a pixel larger
function charge(t: number): Shot {
  const palm = mix(THEME.accent, THEME.bright, Math.min(1, t / (CHARGE_RAMP_FRAMES - 1)))
  return {
    tint: { C: THEME.bright, K: THEME.bright, H: palm },
    over: t >= CHARGE_RAMP_FRAMES - 1 ? PALM_GLOW : [],
    lit: t === ticksOf(CHARGE_MS) - 1,
  }
}

const POSES: { pose: Pose; ms: number; shot: (t: number, busy: boolean) => Shot }[] = [
  { pose: 'STANDBY', ms: STANDBY_MS, shot: standby },
  { pose: 'WAVE', ms: WAVE_MS, shot: wave },
  { pose: 'HOVER', ms: HOVER_MS, shot: hover },
  { pose: 'REPULSOR', ms: REPULSOR_MS, shot: repulsor },
  { pose: 'CHARGE', ms: CHARGE_MS, shot: charge },
]
// the poses in turn, frame by frame: each frame's pose, and `t` the frame within it
const CYCLE = POSES.flatMap(({ pose, ms, shot }) => Array.from({ length: ticksOf(ms) }, (_, t) => ({ pose, shot, t })))

// Whether the suit rests: SUIT_REST_AFTER_MS since the latest stir, an event's end, a crew
// member deployed or the session's start; never while the main loop has a call out, nor
// when none is known.
export function suitResting(input: { now: number; busy: boolean; lastEventAt?: number; deployedAt?: number; startedAt?: number }): boolean {
  const stirs = [input.lastEventAt, input.deployedAt, input.startedAt].filter((t): t is number => t !== undefined)
  return !input.busy && stirs.length > 0 && input.now - Math.max(...stirs) >= SUIT_REST_AFTER_MS
}

// Whether the line under the suit reads `◆ CREW DEPLOYED`: for CREW_SHOW_MS after a spawn.
export function crewDeployed(now: number, deployedAt: number | undefined): boolean {
  return deployedAt !== undefined && now >= deployedAt && now - deployedAt < CREW_SHOW_MS
}

type FrameOpts = { busy: boolean; deployedAt?: number; now: number; resting?: boolean; still?: boolean }

// the held suit is one picture: drawn once
let stillPixels: Pixels | undefined

// The standby suit's pixels at frame `tick`, and its pose: what suitFrame draws as cells.
export function framePixels(tick: number, opts: FrameOpts): { px: Pixels; pose: Pose } {
  if (opts.still) {
    stillPixels ??= drawShot(standbyAt(0, false, false), false)
    return { px: stillPixels, pose: 'STANDBY' }
  }
  const since = opts.deployedAt === undefined ? -1 : opts.now - opts.deployedAt
  const flash = since >= 0 && since < CREW_FLASH_FRAMES * SUIT_TICK_MS
  if (opts.resting) return { px: drawShot(resting(opts.now, opts.busy), flash), pose: 'STANDBY' }
  const f = Number.isFinite(tick) ? Math.max(0, Math.floor(tick)) : 0
  const at = CYCLE[f % CYCLE.length]
  const px = drawShot(at ? at.shot(at.t, opts.busy) : {}, flash)
  const y = f % CANVAS_PX
  px[y] = (px[y] ?? []).map(color => (color === undefined ? undefined : mix(color, THEME.bright, SCAN_MIX)))
  return { px, pose: at?.pose ?? 'STANDBY' }
}

// A shot on the canvas; `flash`: the eyes, unless they blink, and the palms bright.
function drawShot(shot: Shot, flash: boolean): Pixels {
  const colors: Record<string, string> = { ...PX_COLOR, ...(flash ? { E: THEME.bright, Y: THEME.bright } : {}), ...shot.tint }
  if (flash) colors['H'] = THEME.bright
  if (shot.lit) for (const [code, color] of Object.entries(colors)) colors[code] = mix(color, THEME.bright, CHARGE_FLASH_MIX)
  const px: Pixels = Array.from({ length: CANVAS_PX }, () => Array<string | undefined>(SUIT_CANVAS_COLS).fill(undefined))
  for (const part of [BODY, shot.armless ? [] : RIGHT_ARM, shot.over ?? []]) {
    for (const [r, c, v] of part) {
      const row = px[r + OY + (shot.dy ?? 0)]
      if (row) row[c + OX] = colors[v] ?? v
    }
  }
  return px
}

// The standby suit at frame `tick`: the poses in turn, the scan line a pixel row lower each
// frame, the eyes and palms flashing just after a spawn; `resting`, standing by with no scan
// line whatever the tick; `still`, standing by at the start of its breath whatever the tick,
// the times or a spawn. Nothing but the tick and the times decide it.
export function suitFrame(tick: number, opts: FrameOpts): { cells: Cell[][]; pose: Pose } {
  const { px, pose } = framePixels(tick, opts)
  return { cells: pixelsToCells(px, true), pose }
}

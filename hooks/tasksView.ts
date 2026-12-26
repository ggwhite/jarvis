import type { JarvisStatus, JarvisSubtask, JarvisTaskBoard, JarvisTaskItem, JarvisTaskStatus } from '../types'
import type { Seg } from './cockpit'
import { RESULT_ICON, TASK_ICON, withIcon } from './icons'
import { localized, t } from './i18n'
import { ANIM_MS, SPINNER, THEME, cellWidth, fitCells, fmtReadout, padCells } from './jarvis'
import { boardGroups, groupStatus, isFresh, itemFresh, itemRunning, itemStartedAt, itemStatus, topicsOf } from './tasks'
import type { TaskGroup } from './tasks'

export let EMPTY_TEXT: string
localized(() => {
  EMPTY_TEXT = t('tasks.empty')
})

// a subtask row's indent under its item
export const SUB_INDENT = 4
// the narrowest a title is cut to before the right side gives up its parts
export const TITLE_MIN = 8
// a running member's tool name is cut to this many cells
export const TOOL_MAX = 12
// the fewest cells a result is drawn in: its arrow, a space and two cells of text
export const RESULT_MIN = 4

// the page's three parts in order, each under its heading
const SECTIONS = [
  ['running', 'tasks.running'],
  ['planned', 'tasks.planned'],
  ['done', 'tasks.done'],
] as const

type TitleStyle = { color: string; bold?: boolean }
type Look = { icon: Seg; style: TitleStyle }

const stillLook = (icon: string, color: string, title = color): Look => ({ icon: { t: withIcon(icon, ''), color }, style: { color: title } })

// a row's icon and title style while it does not run; `fresh`: just completed, lit bright
const STILL = {
  pending: stillLook(TASK_ICON.pending, THEME.frame, THEME.primary),
  completed: stillLook(TASK_ICON.completed, THEME.success, THEME.frame),
  fresh: stillLook(TASK_ICON.completed, THEME.bright),
}

// A squad member doing a subtask: how its run stands, from jarvis's record of it.
export type AgentBadge = { status: JarvisStatus; waiting?: boolean; ms: number; tool: string }

// who does a subtask: MK-N in the member's color, with its run when the member is listed
export type OwnerMark = { t: string; color: string; agent?: AgentBadge }

// The fold choices pressed so far, by item id: true hides an item's subtasks, false shows them.
export type TaskFolds = Readonly<Record<string, boolean>>

// A drawn row; an item's row with subtasks also carries the item its icon and title fold or
// open, and whether it is folded now; a row saying how many rows are left out above or below
// carries the first row its press scrolls to.
export type TaskLine = { segs: Seg[]; item?: { id: string; folded: boolean }; scroll?: number }

// The rows drawn from the first row shown, `top` (clamped), and the last `top` can be.
export type TaskWindow = { lines: TaskLine[]; top: number; max: number }

// Whether an item's subtasks are hidden: the press's choice, else hidden once it is done.
export const isFolded = (item: JarvisTaskItem, folds: TaskFolds): boolean => folds[item.id] ?? itemStatus(item) === 'completed'

// A topic's fold choice is kept under this key, beside the items' ids.
export const topicKey = (id: string): string => `t:${id}`

// Whether a topic's requests are hidden: the press's choice, else hidden unless it runs or a
// request in it is still inside its turn (a fresh plan of waiting subtasks reads as planned).
export const topicFolded = (group: TaskGroup, folds: TaskFolds): boolean =>
  group.topic === undefined
    ? false
    : (folds[topicKey(group.topic.id)] ?? !(groupStatus(group) === 'in_progress' || group.items.some(i => i.status === 'in_progress')))

// The fold choices of the items and topics still on the board.
export const keptFolds = (folds: TaskFolds | undefined, board: JarvisTaskBoard): Record<string, boolean> =>
  Object.fromEntries(
    Object.entries(folds ?? {}).filter(([id]) => board.items.some(i => i.id === id) || topicsOf(board).some(t => topicKey(t.id) === id)),
  )

// A row's leading indent, kept apart so a button holds its icon and title alone.
export function splitLead(segs: Seg[]): { lead: Seg[]; rest: Seg[] } {
  const first = segs[0]
  return first !== undefined && first.t !== '' && first.t.trim() === '' ? { lead: [first], rest: segs.slice(1) } : { lead: [], rest: segs }
}

// The running icon: the spinner's frame at `now` and a space, as wide as a status icon.
export const spinnerAt = (now: number): string => `${SPINNER[Math.floor(now / ANIM_MS) % SPINNER.length] ?? SPINNER[0]} `

// A row's icon and title style: running spins.
const look = (status: JarvisTaskStatus, fresh: boolean, now: number): Look =>
  status === 'in_progress'
    ? { icon: { t: spinnerAt(now), color: THEME.accent }, style: { color: THEME.bright, bold: true } }
    : STILL[fresh ? 'fresh' : status]

const widthOf = (segs: readonly Seg[]): number => segs.reduce((n, s) => n + cellWidth(s.t), 0)

// parts with one space between each
const spaced = (parts: readonly Seg[]): Seg[] => parts.flatMap((p, k) => (k === 0 ? [p] : [{ t: ' ' }, p]))

const time = (ms: number): Seg => ({ t: fmtReadout(ms), color: THEME.frame })

// One row `width` cells wide: the indent, the icon, the title cut and padded, then the
// roomiest right side of `rights` that leaves the title TITLE_MIN cells (or its whole
// width when shorter), else the last. A `tail` (an item's result) follows the whole title
// where RESULT_MIN cells are left for it, cut first; with less it is not drawn.
function taskRow(
  indent: number,
  icon: Seg,
  title: string,
  style: TitleStyle,
  rights: readonly (readonly Seg[])[],
  width: number,
  tail = '',
): Seg[] {
  const head = indent + cellWidth(icon.t)
  const room = (r: readonly Seg[]) => width - head - (r.length > 0 ? widthOf(r) + 1 : 0)
  const least = Math.min(TITLE_MIN, cellWidth(title))
  const right = rights.find(r => room(r) >= least) ?? rights.at(-1) ?? []
  const avail = Math.max(1, room(right))
  const tailRoom = avail - cellWidth(title) - 1
  const shown: Seg[] =
    tail !== '' && tailRoom >= RESULT_MIN
      ? [{ t: title, ...style }, { t: ' ' }, { t: padCells(withIcon(RESULT_ICON, tail), tailRoom), color: THEME.primary }]
      : [{ t: padCells(title, avail), ...style }]
  return [
    ...(indent > 0 ? [{ t: ' '.repeat(indent) }] : []),
    icon,
    ...shown,
    ...(right.length > 0 ? [{ t: ' ' }, ...right] : []),
  ]
}

// A subtask's right side, roomiest first: its member's run and MK-N (MK-N stays last), or,
// without a member, its own time while running.
function subtaskRights(status: JarvisTaskStatus, startedAt: number | undefined, owner: OwnerMark | undefined, now: number): Seg[][] {
  if (owner === undefined) return status === 'in_progress' && startedAt !== undefined ? [[time(now - startedAt)], []] : [[]]
  const mk: Seg = { t: owner.t, color: owner.color }
  const a = owner.agent
  if (a === undefined) return [[mk]]
  const took = time(a.ms)
  if (a.status === 'running' && a.waiting === true) return [spaced([{ t: t('member.waiting'), color: THEME.primary }, took, mk]), spaced([took, mk]), [mk]]
  if (a.status === 'running') {
    const tool: Seg[] = a.tool === '' ? [] : [{ t: fitCells(a.tool, TOOL_MAX), color: THEME.accent }]
    return [spaced([...tool, took, mk]), spaced([took, mk]), [mk]]
  }
  if (a.status === 'done' || a.status === 'failed') {
    const word: Seg = a.status === 'done' ? { t: t('member.done'), color: THEME.success } : { t: t('member.failed'), color: THEME.error }
    return [spaced([word, took, mk]), spaced([word, mk])]
  }
  return [spaced([{ t: t('member.stale'), color: THEME.error }, mk]), [mk]]
}

// What every row of one draw is made from.
type Draw = { width: number; owner: (agentId: string) => OwnerMark; now: number; folds: TaskFolds }

// A row not built yet: a big board has far more rows than the window shows, so the rows are
// counted first and only those in the window are built.
type LazyRow = () => TaskLine

// An item's or a topic's row: its icon and look by its status, its result, and at the right
// done/total of its parts and, while running, the time since the first of `starts`; the time
// goes first when cells are short.
function headRow(
  d: Draw,
  indent: number,
  title: string,
  of: { status: JarvisTaskStatus; running: boolean; fresh: boolean; result?: string },
  parts: readonly JarvisTaskStatus[],
  starts: readonly (number | undefined)[],
): Seg[] {
  // a partly done one idle between its parts stands still: no spinner, no clock
  const { icon, style } = look(of.status === 'in_progress' && !of.running ? 'pending' : of.status, of.fresh, d.now)
  const done = parts.filter(s => s === 'completed').length
  const count: Seg[] = parts.length > 0 ? [{ t: `${done}/${parts.length}`, color: THEME.frame }] : []
  const began = of.running ? starts.filter(s => s !== undefined) : []
  const rights = began.length === 0 ? [count] : [spaced([...count, time(d.now - Math.min(...began))]), count]
  return taskRow(indent, icon, title, style, rights, d.width, of.result)
}

// An item's row, then its subtasks unless it is folded; the item's row carries its fold
// when it has subtasks to fold.
function itemRows(d: Draw, item: JarvisTaskItem, indent = 0, title = item.title): LazyRow[] {
  const folded = isFolded(item, d.folds)
  const head = (): TaskLine => {
    const of = { status: itemStatus(item), running: itemRunning(item), fresh: itemFresh(item, d.now), result: item.result }
    const segs = headRow(d, indent, title, of, item.subtasks.map(s => s.status), [itemStartedAt(item)])
    return item.subtasks.length > 0 ? { segs, item: { id: item.id, folded } } : { segs }
  }
  if (folded) return [head]
  const subRow = (s: JarvisSubtask): TaskLine => {
    const { icon, style } = look(s.status, isFresh(s, d.now), d.now)
    const who = s.agentId === undefined ? undefined : d.owner(s.agentId)
    return { segs: taskRow(indent + SUB_INDENT, icon, s.title, style, subtaskRights(s.status, s.startedAt, who, d.now), d.width) }
  }
  return [head, ...item.subtasks.map(s => () => subRow(s))]
}

// A topic's rows: its own (by the topic's status, its newest result, requests done/total),
// then its requests one indent in unless folded. A topic of one request, or an item alone, is
// that item's rows, under the topic's title unless the model titled the item.
function groupRows(d: Draw, group: TaskGroup): LazyRow[] {
  const { topic, items } = group
  const [only] = items
  if (topic === undefined || items.length === 1) {
    return only === undefined ? [] : itemRows(d, only, 0, topic !== undefined && only.titleBy !== 'model' ? topic.title : only.title)
  }
  const folded = topicFolded(group, d.folds)
  const head = (): TaskLine => {
    const status = groupStatus(group)
    const fresh = status === 'completed' && items.some(i => itemFresh(i, d.now))
    const of = { status, running: items.some(itemRunning), fresh, result: items.findLast(i => i.result !== undefined)?.result }
    return { segs: headRow(d, 0, topic.title, of, items.map(itemStatus), items.map(itemStartedAt)), item: { id: topicKey(topic.id), folded } }
  }
  return folded ? [head] : [head, ...items.flatMap(i => itemRows(d, i, SUB_INDENT))]
}

// The board as lines at `now` in three parts (進行中, 預計, 已完成), each under its heading,
// an empty part left out; past `room` lines the window from line `top` is drawn, the first row
// saying how many are left out above and the last how many below. A press on either scrolls
// a page less one row; with fewer than three rows of room it stays at the top.
export function taskWindow(
  board: JarvisTaskBoard,
  width: number,
  room: number,
  owner: (agentId: string) => OwnerMark,
  now = 0,
  folds: TaskFolds = {},
  top = 0,
): TaskWindow {
  if (room <= 0) return { lines: [], top: 0, max: 0 }
  const note = (text: string): Seg[] => [{ t: fitCells(text, width), color: THEME.frame }]
  if (board.items.length === 0) return { lines: [{ segs: note(EMPTY_TEXT) }], top: 0, max: 0 }
  const draw: Draw = { width, owner, now, folds }
  const parts = boardGroups(board)
  const rows = SECTIONS.flatMap(([key, label]): LazyRow[] => {
    const groups = parts[key]
    if (groups.length === 0) return []
    const heading = (): TaskLine => ({ segs: [{ t: padCells(`${t(label)} ${groups.length}`, width), color: THEME.frame, bold: true }] })
    return [heading, ...groups.flatMap(g => groupRows(draw, g))]
  })
  const built = (from: number, to: number): TaskLine[] => rows.slice(from, to).map(row => row())
  if (rows.length <= room) return { lines: built(0, room), top: 0, max: 0 }
  if (room < 3) {
    return { lines: [...built(0, room - 1), { segs: note(t('tasks.moreRows', { n: rows.length - (room - 1) })) }], top: 0, max: 0 }
  }
  // at the bottom the rows under the above row run to the end
  const max = rows.length - (room - 1)
  const at = Math.min(max, Math.max(0, Math.floor(top)))
  // a page in the middle, less the row kept in view
  const step = Math.max(1, room - 3)
  const body = built(at, at + room - (at > 0 ? 1 : 0) - (at < max ? 1 : 0))
  const below = rows.length - at - body.length
  return {
    lines: [
      ...(at > 0 ? [{ segs: note(t('tasks.moreAbove', { n: at })), scroll: Math.max(0, at - step) }] : []),
      ...body,
      ...(below > 0 ? [{ segs: note(t('tasks.moreRows', { n: below })), scroll: Math.min(max, at + Math.max(1, body.length - 1)) }] : []),
    ],
    top: at,
    max,
  }
}

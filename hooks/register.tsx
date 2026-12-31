import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement } from 'claude-code'

import type { FleetQuota, JarvisAgent, JarvisUi } from '../types'

import { CREATED, UNKNOWN, editOf, noteChange, repoOf, worktreeOf } from './changes'
import type { ChangeMode, EditSeen, Worktree } from './changes'
import { drawCockpit } from './cockpit'
import type { Ctx } from './cockpit'
import { commitRepoName } from './commitsView'
import type { CommitsCtx } from './commitsView'
import { desktopPage, drawDesktop } from './desktopView'
import type { DesktopUi } from './desktopView'
import { parseQuota } from './fleet'
import { EMPTY_FLEET, FLEET_MS, FLEET_RUN_TIMEOUT_MS, LIMITS_PATH, focusArgv, refreshFleet, withJump } from './fleetSource'
import type { FleetIo } from './fleetSource'
import { createGitPages, dropCommits, dropUnpushed, fetchInto, fileDiff, listChanges, noteBash, refreshRepo, repoList, repoPage, resetGitPages } from './gitPages'
import { RUN_TIMEOUT_MS, createReporter, inHerdr, jarvisText } from './herdr'
import type { Reporter } from './herdr'
import { ioOf, quiet, redraw, startTimer, stopTimer } from './host'
import type { Repeating } from './host'
import { loadLocale, t as tr } from './i18n'
import { desktopTree } from './icons'
import {
  ANIM_MS,
  BOOT_ANIM_MS,
  BOOT_MS,
  IDLE_MS,
  LIST_FAILS_MAX,
  MAIN_ACTOR,
  MAIN_SOURCE,
  SEEN_MS,
  SPINNER,
  addAgent,
  addEvent,
  bootStage,
  buildCockpit,
  costOf,
  describeCall,
  finishTurn,
  healthOfState,
  loopActors,
  markStale,
  needsReconcile,
  noteTool,
  reconcileAgents,
  runningOf,
  scanFrame,
  stuckAgents,
  tickMs,
} from './jarvis'
import type { Completion, EngineAgent } from './jarvis'
import { LOAD_MS, createLearn } from './learn'
import type { Learn } from './learn'
import { ledgerDir } from './ledger'
import { LESSON_TOOL, LESSON_TOOL_SPEC } from './lessons'
import type { LessonOp, LessonsView } from './lessonsView'
import type { RepoView } from './repoViews'
import { KEPT_KEYS, settled } from './restore'
import { change, changed, createHeld, hydrate, patched, readBoard, readChanges, readHeld, rehydrate, restored, updateBoard, updateChanges } from './state'
import { SUIT_REST_TICK_MS } from './suit'
import {
  CLASSIFY_SYSTEM,
  RESULT_MAX,
  SUMMARY_MODEL,
  SUMMARY_SYSTEM,
  SUMMARY_TIMEOUT_MS,
  SUMMARY_TOKENS,
  classifyAsk,
  cleanSummary,
  clipInput,
  parseClassify,
  resultAsk,
} from './summary'
import type { LastAsk } from './summary'
import {
  EMPTY_BOARD,
  TASK_PROMPT,
  TASK_SECTION_ID,
  TASK_TOOL,
  TASK_TOOL_SPEC,
  applyTask,
  boardLive,
  closeResults,
  dropIdle,
  endTurn,
  fromTaskCreate,
  fromTaskUpdate,
  fromTodos,
  markWorked,
  openRequest,
  recordsRequest,
  requestContext,
  requestTitle,
  requestsEnding,
  slashName,
  startTurn,
  topicCandidates,
  withClassified,
  withResult,
} from './tasks'
import type { TaskReply, TopicCandidate } from './tasks'
import { keptFolds } from './tasksView'

export { ioOf }

const PANE = 'jarvis'
const MAX_EARLY = 100
// how many recorded prompts are kept for their results' summaries
const MAX_ASKS = 50
// the fleet page counts as in view a poll period past SEEN_MS: a drawing that lands after
// the next tick does not stop the poll
const FLEET_SEEN_MS = SEEN_MS + FLEET_MS
// the standby suit reads the usagebar cache at most this often
const QUOTA_EVERY_MS = 30_000
// Tool calls that last as long as the agents they start, whose own calls are tracked:
// counting them in flight would hide a stuck subagent.
const UNTRACKED = new Set(['Agent', 'Workflow'])

const tick = atom({ plugin: 'jarvis', key: 'tick' } as const, { n: 0, now: 0 })
const fleet = atom({ plugin: 'jarvis', key: 'fleet' } as const, EMPTY_FLEET)
const fleetCursor = atom({ plugin: 'jarvis', key: 'fleetCursor' } as const, {})
const standbyQuota = atom({ plugin: 'jarvis', key: 'standbyQuota' } as const, null as FleetQuota | null)
const suit = atom({ plugin: 'jarvis', key: 'suit' } as const, { n: 0 })

type Input = Record<string, unknown>
type Clock = Pick<EngineInterface, 'clock'>

// the clock's time, or undefined where there is none: what it would stamp is then left out
const stampNow = ($: Clock): Promise<number | undefined> => quiet(() => $.clock.now())

// drops the oldest entry of a map or set grown past `max`
const keepNewest = (held: Map<string, unknown> | Set<string>, max: number): void => {
  const [oldest] = held.keys()
  if (held.size > max && oldest !== undefined) held.delete(oldest)
}

// The small model's reply as it came, '' when there is none: refused, failed, cut off or empty.
async function askSmall($: Pick<EngineInterface, 'model'>, system: string, prompt: string): Promise<string> {
  const r = await quiet(() =>
    $.model.complete({ model: SUMMARY_MODEL, system, prompt, maxTokens: SUMMARY_TOKENS, effort: 'low', timeoutMs: SUMMARY_TIMEOUT_MS }),
  )
  return r?.isAnswered ? r.text : ''
}

// A file's `orig` the first time an edit to it is seen: the record's own when it already
// has one, else its content before cached under `cacheDir`.
async function firstOrig($: Pick<EngineInterface, 'fs' | 'process' | 'state'>, seen: EditSeen, cacheDir: string): Promise<string> {
  const had = (await quiet(() => readChanges($)))?.find(c => c.path === seen.path)?.orig
  if (had !== undefined) return had
  if (seen.created) return CREATED
  if (seen.original === null || cacheDir === '') return UNKNOWN
  const file = `${cacheDir}/${crypto.randomUUID()}.orig`
  return (await ioOf($).write(file, seen.original)) ? file : UNKNOWN
}

// What an open says: whether a surface draws the pane, and why not; an engine whose open
// answers nothing counts as placed.
type PaneOpened = { isPlaced: boolean; reason?: string }

// opens the pane, its boot screen from the time handed to boot (undefined: none); false when it could not open
async function openPane($: Pick<EngineInterface, 'clock' | 'ui'>, s: Session): Promise<PaneOpened | false> {
  // no clock: no boot screen
  s.bootAt = await stampNow($)
  try {
    const out = (await $.ui.open({ id: PANE, title: 'Jarvis' })) as Partial<PaneOpened> | undefined
    return out?.isPlaced === false ? { isPlaced: false, ...(typeof out.reason === 'string' ? { reason: out.reason } : {}) } : { isPlaced: true }
  } catch {
    s.bootAt = undefined
    return false
  }
}

// /jarvis's answer. Typed at this machine (or where the origin is not said) it is as ever; sent
// over the Remote Control bridge it says where the pane went: on a remote surface that attached,
// on the terminal alone (which the remote view does not show), or not placed and why.
export function jarvisOpenText(opened: PaneOpened | false, origin: string | undefined, surfaces: readonly string[]): string {
  if (opened === false) return tr('pane.openFailed')
  if (origin !== 'bridge') return tr('pane.opened')
  const remote = surfaces.some(s => s !== 'terminal')
  const note = tr('pane.rcNote')
  if (opened.isPlaced) return remote ? tr('pane.opened') : tr('pane.openedTerminal', { note })
  const why = opened.reason === undefined || opened.reason === '' ? tr('pane.noSurface') : tr('pane.noRoom', { reason: opened.reason })
  return remote ? tr('pane.notPlaced', { why }) : tr('pane.notPlacedNote', { why, note })
}
// What the engine says of its agents, as reconcileAgents reads it; undefined when it
// cannot say (the listing failed or came back empty).
async function engineAgents($: Pick<EngineInterface, 'agent'>): Promise<EngineAgent[] | undefined> {
  const list = await quiet(() => $.agent.list())
  return list === undefined || list.length === 0
    ? undefined
    : list.map(a => ({ id: a.id, status: a.status, type: a.type, description: a.description }))
}

// Whether the engine shows the pane: only it can say once the pane has gone undrawn past
// SEEN_MS, as only a drawing marks it seen. Shown when it cannot say, so a late tick still
// brings the drawing back.
async function paneShown($: Pick<EngineInterface, 'ui'>): Promise<boolean> {
  const panes = await quiet(() => $.ui.panes())
  if (panes === undefined) return true
  const pane = panes.find(p => p.id === PANE)
  return pane !== undefined && pane.isShown && pane.isPlaced
}

// What a worktree's tree keeps for its 返回: `back` when it leads to another repo (the worktree
// was opened from there), else the one a branch opened in that worktree carries; none otherwise.
const worktreeBack = ({ repoBack, commitRepo }: JarvisUi): JarvisUi['repoBack'] =>
  repoBack === undefined ? undefined : repoBack.repo !== commitRepo ? { repo: repoBack.repo, view: repoBack.view } : repoBack.back

// What the hooks keep between events, beside the state held in memory.
const createSession = () => ({
  ...createHeld(),
  // A subagent can finish before its spawn has been recorded; its turns are parked here.
  early: new Map<string, Completion[]>(),
  // each recorded request's prompt by its rid, cut, for its result's summary
  asks: new Map<string, string>(),
  // the request sent last, for the next one's topic: its rid, title and topic once placed
  lastAsk: undefined as (LastAsk & { rid: string }) | undefined,
  // ids the engine was asked about on a tool call and did not list: not asked again
  unknown: new Set<string>(),
  // the engine's agent listings in a row that said nothing
  listFails: 0,

  // where the session started, $HOME, and where originals are cached
  names: { cwd: '', home: '' },
  cacheDir: '',
  // which directory stands in which repo, each file's original as its first edit settles it, and
  // each repo's worktree, as its .git file names it
  repoCache: new Map<string, string | null>(),
  origs: new Map<string, Promise<string>>(),
  worktrees: new Map<string, Worktree | null>(),
  git: createGitPages(),

  // the learning loop's recorder, set by session.start
  learn: undefined as Learn | undefined,
  // the Lessons page as last worked out, by which recorder and when; dropped by a flush, a press
  // or a load that found something new
  lessons: undefined as { of: Learn; at: number; view: LessonsView } | undefined,
  // lessons whose press is still being carried out: a second press on one is ignored
  lessonBusy: new Set<string>(),

  reporter: undefined as Reporter | undefined,
  ticking: { period: 0 } as Repeating,
  // when the tick last did its once-a-second work
  slowAt: -Infinity,
  // when the pane was last drawn: the tick animates only a pane in view
  drawnAt: -Infinity,
  // when the pane was opened, at session start or by /jarvis: its boot plays until a drawing finds it over
  bootAt: undefined as number | undefined,
  // the person closed the pane by hand since it last opened
  paneClosed: false,
  // when the session started: the standby suit's uptime
  startedAt: undefined as number | undefined,

  // what needs the session's own clock, set by session.start: the tick run at a period, the
  // fleet page's poll and its jump, the standby suit's quota read and its frames
  pace: undefined as ((ms: number) => void) | undefined,
  fleetOn: undefined as ((now: number) => void) | undefined,
  fleetJump: undefined as ((paneId: string) => void) | undefined,
  quotaOn: undefined as ((now: number) => void) | undefined,
  suitOn: undefined as ((now: number, ms: number) => void) | undefined,
  fleetPoll: { period: 0 } as Repeating,
  fleetEnabled: false,
  suitFrames: { period: 0 } as Repeating,

  // Desktop's layout, read by the first Desktop drawing: the native one, or the cell grid by
  // JARVIS_DESKTOP_LAYOUT=cells
  desktopLayout: undefined as string | undefined,
  // the 任務 page's window as last drawn on the cell grid, and any other page's under the pinned
  // title and tab bars (max 0: it fits); undefined while the other, or Desktop, is drawn
  tasksWindow: undefined as { top: number; max: number } | undefined,
  pageWindow: undefined as { top: number; max: number } | undefined,
})
type Session = ReturnType<typeof createSession>

// ---- the tick ----

const inView = (s: Session, now: number) => now - s.drawnAt <= SEEN_MS
// the boot, or the tasks page's work, moves while the pane is in view; the board counts as live
// for three ANIM_MS past FRESH_MS, so a tick lands after the highlight ends and repaints it even
// when the timer runs late
const animating = (s: Session, now: number): boolean =>
  inView(s, now) && (s.bootAt !== undefined || (s.ui.page === 'tasks' && boardLive(s.tasks, now - 3 * ANIM_MS)))
// the tick period at `now`: the boot's own while it plays, else tickMs's
const paceAt = (s: Session, now: number, live = animating(s, now)) =>
  s.pace?.(s.bootAt !== undefined && inView(s, now) && now - s.bootAt < BOOT_MS ? BOOT_ANIM_MS : tickMs(s.agents, now, s.drawnAt, live))

// `waitingOnly` as reconcileAgents takes it
async function reconcile($: Pick<EngineInterface, 'agent' | 'state'>, s: Session, now: number, waitingOnly = false): Promise<void> {
  const info = await engineAgents($)
  s.listFails = info === undefined ? s.listFails + 1 : 0
  if (info !== undefined) change($, s, 'agents', list => reconcileAgents(list, info, now, waitingOnly) as JarvisAgent[])
}

function flushLessons(s: Session, now: number): void {
  if (!s.learn?.due(now)) return
  s.lessons = undefined
  void s.learn.flush(now)
}

// At most once per IDLE_MS: marks lost subagents, feeds the recorder and the Herdr row.
async function slowBeat($: Pick<EngineInterface, 'ui'>, s: Session, now: number): Promise<void> {
  const live = runningOf(s.agents)
  if (s.learn) {
    if (live.length > 0) {
      s.learn.health(loopActors(s.events, new Set(live.map(a => a.id))), stuckAgents(live, s.events, s.inflight, now))
    }
    flushLessons(s, now)
    // other sessions' rows and lessons, read again at most every LOAD_MS whether the page is
    // shown or not; the page is worked out again when they changed
    void s.learn.load(now).then(changed => {
      if (!changed) return
      s.lessons = undefined
      redraw($)
    })
  }
  await s.reporter?.step(jarvisText(s.agents, healthOfState(s, now)), now)
}

// The session's one tick, started at session.start: it counts the clock of running rows and
// turns the spinners. It runs every ANIM_MS while a subagent runs (not waiting) or the tasks
// page has work that moves, every BOOT_ANIM_MS while the boot plays, and the pane is in view,
// every IDLE_MS otherwise; with nothing running and nothing animating, or the pane not shown,
// it writes nothing, so nothing redraws.
async function tickOnce($: Pick<EngineInterface, 'clock' | 'state' | 'agent' | 'ui'>, s: Session): Promise<void> {
  const now = await $.clock.now()
  const due = now - s.slowAt >= IDLE_MS
  if (due) {
    if (needsReconcile(s.agents, now)) await reconcile($, s, now)
    change($, s, 'agents', list => markStale(list, now, s.listFails < LIST_FAILS_MAX) as JarvisAgent[])
  }
  const live = animating(s, now)
  if (live || (runningOf(s.agents).length > 0 && (inView(s, now) || (await paneShown($))))) {
    await update($, tick, t => ({ n: t.n + 1, now }))
  }
  paceAt(s, now, live)
  if (!due) return
  s.slowAt = now
  await slowBeat($, s, now)
}

// ---- the session ----

// The learning loop's recorder for this session.
async function startLearn($: Pick<EngineInterface, 'clock' | 'fs' | 'process' | 'session' | 'ui'>, s: Session): Promise<void> {
  const now = await $.clock.now()
  // a second start (a hot reload) writes down what the last recorder still holds
  await s.learn?.flush(now)
  s.learn = undefined
  const session = await $.session.id()
  const made = createLearn(
    { ...ioOf($), list: dir => $.fs.list(dir) },
    { home: s.names.home, session, project: s.names.cwd.split('/').filter(Boolean).pop() ?? '' },
  )
  s.learn = made
  // read once the start has returned, or as soon as a prompt, the lesson tool or the Lessons page
  // waits for it; a resumed session's flush reads its own rows first, so it never writes over them
  const first = async () => {
    await made.ready(now)
    s.lessons = undefined
    redraw($)
    await made.backfill(now)
  }
  await $.clock.after(1, () => void first())
}

// The fleet page's poll, which runs while it is the page and was drawn within FLEET_SEEN_MS, and
// its jump to a session's pane.
function startFleet($: Pick<EngineInterface, 'clock' | 'fs' | 'process' | 'state'>, s: Session): void {
  const host = ioOf($, FLEET_RUN_TIMEOUT_MS)
  const run: FleetIo['run'] = async argv => {
    const r = await host.run(argv)
    return r && { ...r, truncated: r.truncated === true }
  }
  const io: FleetIo = { ...host, run, home: s.names.home }
  let busy = false
  let seenAt = -Infinity
  const refresh = async () => {
    if (busy) return
    busy = true
    // when it fails the fleet page keeps what it showed
    await quiet(async () => {
      const out = await refreshFleet(io, await read($, fleet), await read($, fleetCursor), await $.clock.now())
      await update($, fleetCursor, () => out.cursor)
      await update($, fleet, () => out.view)
    })
    busy = false
  }
  stopTimer(s.fleetPoll)
  s.fleetOn = now => {
    seenAt = now
    if (!s.fleetEnabled || s.fleetPoll.timer !== undefined) return
    startTimer($, s.fleetPoll, FLEET_MS, async () => {
      const { page } = s.ui
      if ((page === 'fleet' || page === 'fleetDetail') && (await $.clock.now()) - seenAt <= FLEET_SEEN_MS) await refresh()
      else stopTimer(s.fleetPoll)
    })
    void quiet(() => $.clock.after(1, () => void refresh()))
  }
  s.fleetJump = paneId =>
    void quiet(async () => {
      const r = await io.run(focusArgv(paneId))
      const why = (r?.stderr ?? '').trim() || tr('fleet.herdrNoReply')
      await update($, fleet, v => withJump(v, r?.exitCode === 0 ? undefined : { paneId, text: tr('fleet.jumpFailed', { why }) }))
    })
}

// The standby suit's quota read and its frames, what the last session left of either cleared.
async function startSuit($: Pick<EngineInterface, 'clock' | 'fs' | 'process' | 'state'>, s: Session): Promise<void> {
  const io = ioOf($)
  let readAt = -Infinity
  let seenAt = -Infinity
  s.quotaOn = now => {
    if (s.names.home === '' || now - readAt < QUOTA_EVERY_MS) return
    readAt = now
    const readQuota = async () => {
      const q = parseQuota(await io.read(`${s.names.home}/${LIMITS_PATH}`))
      await update($, standbyQuota, () => q ?? null)
    }
    void quiet(() => $.clock.after(1, () => quiet(readQuota) as Promise<void>))
  }
  // the last session's quota read, frame, deployment and hold left behind; written only when
  // there are any
  await quiet(async () => {
    if ((await read($, standbyQuota)) !== null) await update($, standbyQuota, () => null)
  })
  stopTimer(s.suitFrames)
  await quiet(async () => {
    const last = await read($, suit)
    if (last.n !== 0 || last.deployedAt !== undefined || last.paused === true) await update($, suit, () => ({ n: 0 }))
  })
  // The standby suit's frames, drawn within SEEN_MS: a drawing without the suit stops them at
  // once, one not drawn again, here. At rest the turn waits at its start: woken, it plays from
  // STANDBY.
  s.suitOn = (now, ms) => {
    seenAt = now
    startTimer($, s.suitFrames, ms, () =>
      quiet(async () => {
        if ((await $.clock.now()) - seenAt > SEEN_MS) stopTimer(s.suitFrames)
        else await update($, suit, x => ({ ...x, n: ms === SUIT_REST_TICK_MS ? 0 : x.n + 1 }))
      }),
    )
  }
}

// ---- tool calls, turns and prompts ----

// The built-in task tools' calls, mirrored onto the board.
async function recordTasks(
  $: Pick<EngineInterface, 'state'>,
  s: Session,
  tool: string,
  input: Input,
  result: unknown,
  actor: string | undefined,
): Promise<void> {
  if (tool === 'TodoWrite') await updateBoard($, s, b => fromTodos(b, input['todos'], actor))
  else if (tool === 'TaskUpdate') await updateBoard($, s, b => fromTaskUpdate(b, input))
  else if (tool === 'TaskCreate') {
    const created = (result as { task?: { id?: unknown } } | undefined)?.task
    await updateBoard($, s, b => fromTaskCreate(b, created?.id, input['subject'], actor))
  }
}

// Records what an edit tool changed: its original cached the first time the file is seen, its
// repo (and the repo a worktree was added from), and who changed it. The first edit to reach
// here owns the file's original: `origs` holds it from before any await, so a later edit only
// joins.
async function recordChange(
  $: Pick<EngineInterface, 'fs' | 'process' | 'state'>,
  s: Session,
  tool: string,
  result: unknown,
  actor: string,
): Promise<void> {
  const seen = editOf(tool, result)
  if (!seen) return
  const first = s.origs.get(seen.path) ?? firstOrig($, seen, s.cacheDir)
  s.origs.set(seen.path, first)
  const orig = await first
  const io = ioOf($)
  const repo = await repoOf(io, seen.path, s.repoCache)
  if (repo !== null && !s.worktrees.has(repo)) s.worktrees.set(repo, (await worktreeOf(io, repo)) ?? null)
  const worktree = repo === null ? undefined : (s.worktrees.get(repo) ?? undefined)
  await updateChanges($, l => noteChange(l, { path: seen.path, repo, actor, orig, ...(worktree && { worktree }) }))
}

// A subagent's tool call: the agent listed when its spawn was not seen (asked of the engine
// once), its tool and the time noted. Answers its type, for the event's label.
async function noteSubagentCall($: Pick<EngineInterface, 'agent' | 'state'>, s: Session, id: string, tool: string, now: number): Promise<string> {
  const known = () => s.agents.some(a => a.id === id)
  const note = () => quiet(() => changed($, s, 'agents', list => (list.some(a => a.id === id) ? noteTool(list, id, tool, now) : list)))
  const noted = note()
  // one memory does not hold may still be on the state: another copy of this module listed it
  if (!known()) await noted
  if (!s.unknown.has(id) && !known()) {
    const listed = await engineAgents($)
    const info = listed?.find(a => a.id === id)
    if (listed !== undefined && info === undefined) {
      s.unknown.add(id)
      keepNewest(s.unknown, MAX_EARLY)
    }
    const found = info && { id, type: info.type ?? 'subagent', description: info.description ?? '', model: '', now }
    if (found) {
      change($, s, 'agents', list => (list.some(a => a.id === id) ? list : addAgent(list, found)))
      void note()
    }
  }
  void quiet(() => update($, tick, t => ({ n: t.n + 1, now })))
  paceAt(s, now)
  return s.agents.find(a => a.id === id)?.type ?? 'subagent'
}

// a subagent's turn ended: its row and its ledger row close
async function endSubagentTurn(
  $: Pick<EngineInterface, 'agent' | 'state'>,
  s: Session,
  id: string,
  c: Completion,
  answer: string,
  now: number,
): Promise<void> {
  let known = false
  await quiet(() =>
    changed($, s, 'agents', list => {
      known = list.some(a => a.id === id)
      return known ? finishTurn(list, id, c, now) : list
    }),
  )
  if (known) {
    // the engine has most likely not ended it yet: running is left to the tick
    await reconcile($, s, now, true)
  } else {
    s.early.set(id, [...(s.early.get(id) ?? []), c])
    keepNewest(s.early, MAX_EARLY)
  }
  const model = c.usage?.model || (s.agents.find(a => a.id === id)?.model ?? '')
  const cost = c.usage && costOf(model, c.usage)
  s.learn?.finish(id, { ...c, answer, ...(cost !== undefined && { cost }) }, now)
}

// What a request item's turn came to, or its plan's, summed up by the small model beside its title.
async function resultLater(
  $: Pick<EngineInterface, 'model' | 'state'>,
  s: Session,
  rid: string,
  prompt: string,
  answer: string,
  subtasks: readonly string[],
): Promise<void> {
  const result = cleanSummary(await askSmall($, SUMMARY_SYSTEM, resultAsk(prompt, answer, subtasks)), RESULT_MAX)
  if (result !== '') await quiet(() => updateBoard($, s, b => withResult(b, rid, result)))
}

// A request item's title and topic, from one call of the small model: with no reply its prompt
// line stays and it gets a topic of its own.
async function classifyLater($: Pick<EngineInterface, 'model' | 'state'>, s: Session, rid: string, sent: string): Promise<void> {
  const before = s.lastAsk && { title: s.lastAsk.title, ...(s.lastAsk.topic !== undefined && { topic: s.lastAsk.topic }) }
  s.lastAsk = { rid, title: requestTitle(sent) }
  const candidates: TopicCandidate[] = topicCandidates(s.tasks)
  const { title, choice } = parseClassify(await askSmall($, CLASSIFY_SYSTEM, classifyAsk(sent, candidates, before)), candidates)
  const board = await quiet(() => updateBoard($, s, b => withClassified(b, rid, title, choice)))
  const item = board?.items.find(i => i.rid === rid)
  if (item?.topic !== undefined && s.lastAsk?.rid === rid) s.lastAsk = { rid, title: item.title, topic: item.topic }
}

// ---- the pane's presses ----

// What a press on the pane changes. One that changes the page starts the new one at its top:
// the first row shown under the pinned title and tab bars, the last page's, is dropped with it.
type SetUi = (to: Partial<JarvisUi> | ((u: JarvisUi) => Partial<JarvisUi>)) => void
const setUiOf = ($: Pick<EngineInterface, 'state'>, s: Session): SetUi => to =>
  change($, s, 'ui', u => {
    const next = patched(u, typeof to === 'function' ? to(u) : to)
    if (next.page === u.page) return next
    s.pageWindow = undefined
    return patched(next, { pageTop: undefined })
  })

// the commits mode's presses; `shown` is the ui the page was drawn from
const commitPresses = ($: Pick<EngineInterface, 'fs' | 'process' | 'ui'>, s: Session, setUi: SetUi, shown: JarvisUi) => ({
  openRepo: (repo: string) =>
    setUi({ page: 'commitTree', commitRepo: repo, repoView: 'log', commitRef: undefined, repoBack: undefined, goneOpen: undefined, remoteOpen: undefined }),
  openCommit: (sha: string) => setUi({ page: 'commitDiff', commitSha: sha, commitFile: undefined }),
  openFile: (path: string) => setUi({ page: 'commitDiff', commitFile: path }),
  openStash: (sha: string) => setUi({ page: 'stashDiff', stashSha: sha, commitFile: undefined }),
  openStashFile: (path: string) => setUi({ page: 'stashDiff', commitFile: path }),
  refreshList: () => {
    dropCommits(s.git)
    redraw($)
  },
  refreshTree: () => {
    refreshRepo(s.git, shown.commitRepo ?? '', shown.repoView ?? 'log')
    redraw($)
  },
  // a branch's tree drops its branch; a worktree's keeps where its 返回 goes
  setView: (view: RepoView) => setUi(u => ({ page: 'commitTree', repoView: view, commitRef: undefined, repoBack: worktreeBack(u) })),
  // a branch opened in a worktree's tree goes back to its 分支, then where the worktree goes back to
  openBranch: (ref: string) =>
    setUi(u => {
      const back = worktreeBack(u)
      return { page: 'commitTree', repoView: 'log', commitRef: ref, repoBack: { repo: u.commitRepo ?? '', view: 'branches', ...(back && { back }) } }
    }),
  toggleGone: () => setUi(u => ({ goneOpen: u.goneOpen === true ? undefined : true })),
  toggleRemote: () => setUi(u => ({ remoteOpen: u.remoteOpen === true ? undefined : true })),
  openWorktree: (path: string) =>
    setUi(u => ({
      page: 'commitTree',
      commitRepo: path,
      repoView: 'log',
      repoBack: { repo: u.commitRepo ?? '', view: 'worktrees' },
      commitRef: undefined,
      goneOpen: undefined,
      remoteOpen: undefined,
    })),
  back: () =>
    setUi(({ repoBack: to }) => ({
      ...(to ? { page: 'commitTree', commitRepo: to.repo, repoView: to.view } : { page: 'changes' }),
      commitRef: undefined,
      repoBack: to?.back,
    })),
  fetch: () => void fetchInto($, s.git, shown.commitRepo ?? ''),
})

// The Lessons page, from what the recorder holds (the slow tick reads the ledger, never a
// drawing): worked out again after a press, a flush, a load that found something new, or
// LOAD_MS; no recorder (no HOME) is the empty page.
const lessonsPage = async (s: Session, now: number, session: string): Promise<LessonsView> => {
  const l = s.learn
  if (!l) return { health: [], lessons: [], ledgerPath: ledgerDir(s.names.home || '~'), session }
  await l.ready(now)
  if (s.lessons === undefined || s.lessons.of !== l || now - s.lessons.at >= LOAD_MS) {
    s.lessons = { of: l, at: now, view: { health: l.health14(now), lessons: l.lessons(now), ledgerPath: ledgerDir(s.names.home), session } }
  }
  return s.lessons.view
}

// A lesson's press: the recorder acts, the page is worked out again at once (memory-mcp may
// take a while), then once more when the press is written down; a second press on the same
// lesson before that is ignored.
async function lessonPress($: Pick<EngineInterface, 'clock' | 'ui'>, s: Session, op: LessonOp, key: string): Promise<void> {
  const l = s.learn
  if (!l || s.lessonBusy.has(key)) return
  s.lessonBusy.add(key)
  const again = () => {
    s.lessons = undefined
    redraw($)
  }
  // when it fails the lesson stays as it was
  await quiet(async () => {
    const at = await $.clock.now()
    const act = { approve: l.approve, reject: l.reject, cancel: l.cancel, retry: l.retry, retryHere: l.retry, revert: l.requestRevert }[op]
    const pending = act(key, at)
    again()
    await pending
    await l.flush(at)
  })
  s.lessonBusy.delete(key)
  again()
}

export const register: Register = on => {
  const s = createSession()

  on('session.start', async ($, e, next) => {
    await hydrate($, s)
    s.unknown.clear()
    s.listFails = 0
    // the locale first: the board's tool registers with its words
    await loadLocale($)
    // each is optional: without the board's tool the tasks page shows what the built-in task tools
    // did, without the lesson tool lessons are still recorded and offered
    await quiet(() => $.command.register({ name: 'jarvis', description: 'Show a live pane of subagent dispatch' }))
    await quiet(() => $.tool.register(TASK_TOOL_SPEC))
    await quiet(() => $.tool.register(LESSON_TOOL_SPEC))
    s.startedAt = await stampNow($)

    s.reporter = undefined
    s.names.cwd = e.cwd
    s.names.home = ''
    s.fleetEnabled = false
    await quiet(async () => {
      const paneId = await $.env.get('HERDR_PANE_ID')
      const isIn = inHerdr(await $.env.get('HERDR_ENV'), paneId)
      s.names.home = (await $.env.get('HOME')) ?? ''
      s.fleetEnabled = isIn && s.names.home !== ''
      if (isIn && paneId !== undefined) {
        const io = ioOf($, RUN_TIMEOUT_MS)
        s.reporter = createReporter(paneId, async argv => (await io.run(argv))?.exitCode === 0)
      }
    })
    await quiet(() => startLearn($, s))
    const tmp = await quiet(async () => ((await $.env.get('TMPDIR')) ?? '/tmp').replace(/\/+$/, '') || '/tmp')
    s.cacheDir = tmp === undefined ? '' : `${tmp}/claude-jarvis-changes/${crypto.randomUUID()}`

    s.slowAt = -Infinity
    stopTimer(s.ticking)
    // a broken tick must never reach Claude's work
    s.pace = ms => startTimer($, s.ticking, ms, () => quiet(() => tickOnce($, s)))
    s.pace(IDLE_MS)

    startFleet($, s)
    await startSuit($, s)
    change($, s, 'inflight', () => [])
    // the pane is optional: one that cannot open waits for /jarvis
    s.paneClosed = false
    await openPane($, s)

    return next(e)
  })

  // ---- the session -------------------------------------------------------

  // the person's own close: a remote client attaching later does not open it again
  on('ui.close', async ($, e, next) => {
    const out = await next(e)
    if (e.id === PANE && (e as { origin?: { kind?: string } }).origin?.kind === 'person') s.paneClosed = true
    return out
  })

  // A phone or the desktop app joining the session gets the pane as session.start opens it,
  // unless the person closed it; no boot screen replays on the terminal. An engine without
  // the event leaves remote clients to /jarvis.
  try {
    on('session.attach', async ($, e, next) => {
      const out = await next(e)
      const surface = (e as { surface?: string }).surface
      if ((surface === 'desktop' || surface === 'mobile') && !s.paneClosed) await quiet(() => $.ui.open({ id: PANE, title: 'Jarvis' }))
      return out
    })
  } catch {
    // no session.attach on this engine
  }

  // the board's instructions, where the request offers the board's tool
  on('prompt.compose', async ($, e, next) => {
    const out = await next(e)
    if (!e.tools.includes(TASK_TOOL) || out.sections.some(x => x.id === TASK_SECTION_ID)) return out
    return { sections: [...out.sections, { id: TASK_SECTION_ID, text: TASK_PROMPT, scope: 'session' as const }] }
  })

  on('command.run', { command: 'jarvis' }, async ($, e) => {
    s.paneClosed = false
    const opened = await openPane($, s)
    const origin = (e as { origin?: { kind?: unknown } }).origin?.kind
    // no roster: the terminal alone
    const surfaces = origin === 'bridge' ? await quiet(() => $.session.surfaces()) : undefined
    return { text: jarvisOpenText(opened, typeof origin === 'string' ? origin : undefined, surfaces ?? []) }
  })

  // the session's end writes down what the recorder still holds
  on('session.end', async ($, e, next) => {
    await quiet(async () => s.learn?.flush(await $.clock.now()))
    return next(e)
  })

  // The engine writes back what the conversation it resumes, forks or rewinds to had kept.
  on('state.set', { plugin: 'jarvis', key: [...KEPT_KEYS] }, async ($, e, next) => {
    if (next.origin.plugin !== 'engine') return next(e)
    const value = await settled($, e.key, e.value)
    if (value === undefined) return { deny: 'not a value of jarvis' }
    const out = await next({ ...e, value } as typeof e)
    await quiet(() => restored($, s, e.key))
    return out
  })

  // A new or cleared session starts with an empty board and changes page; a resumed or forked one
  // with its own, which the engine writes back before or after this. A compaction keeps everything.
  on('classic.SessionStart', async ($, e, next) => {
    if (e.source === 'compact') return next(e)
    await rehydrate($, s)
    s.repoCache.clear()
    s.origs.clear()
    s.worktrees.clear()
    resetGitPages(s.git)
    s.asks.clear()
    s.lastAsk = undefined
    if (e.source === 'startup' || e.source === 'clear') {
      await quiet(() => updateBoard($, s, () => EMPTY_BOARD))
      await quiet(() => updateChanges($, () => []))
    }
    // the commit tree, commit diff and stash diff pages go back to the repo list, as a diff page
    // does; the branches' gone and 只在遠端 groups fold; the 任務 page forgets its fold choices
    // and goes back to its top, as any page under the pinned bars does
    s.pageWindow = undefined
    const folded = { goneOpen: undefined, remoteOpen: undefined, taskFolds: undefined, taskTop: undefined, pageTop: undefined }
    const home = { page: 'changes', commitRef: undefined, repoBack: undefined, repoView: undefined, stashSha: undefined } as const
    change($, s, 'ui', u => patched(u, u.page === 'commitTree' || u.page === 'commitDiff' || u.page === 'stashDiff' ? { ...folded, ...home } : folded))
    return next(e)
  })

  // ---- subagents and tool calls ------------------------------------------

  on('agent.spawn', async ($, e, next) => {
    const out = await next(e)
    const id = out.agentId
    if (id === undefined) return out
    // recording may fail; the spawn itself already happened
    await quiet(async () => {
      await hydrate($, s)
      const now = await $.clock.now()
      const model = out.model || e.model || ''
      const parked = s.early.get(id) ?? []
      s.early.delete(id)
      const { subagentType: type, description, workflow } = e
      const spawned = { id, type, description, model, now, ...(workflow && { workflow: { runId: workflow.runId, agentIndex: workflow.agentIndex } }) }
      change($, s, 'agents', list => parked.reduce((rows, c) => finishTurn(rows, id, c, now), addAgent(list, spawned)))
      s.learn?.spawn({
        id,
        type: e.fork ? 'fork' : type,
        model,
        background: e.background === true,
        desc: description,
        promptLen: e.prompt?.length ?? 0,
        at: now,
      })
      await update($, tick, t => ({ n: t.n + 1, now }))
      // a suit held still plays no deployment
      if ((await read($, suit)).paused !== true) await update($, suit, x => ({ ...x, deployedAt: now }))
      paceAt(s, now)
    })
    return out
  })

  // The board's tool. The board is changed inside the write, so calls from parallel
  // subagents each land on the board the last one left.
  on('tool.call', { tool: 'mcp__jarvis__task' }, async ($, e) => {
    const input = e as unknown as Input
    const now = await stampNow($)
    await hydrate($, s)
    let reply: TaskReply | undefined
    // the subtask's agent before this call, for the learning loop's redispatch
    let prev: string | undefined
    const written = await quiet(() =>
      updateBoard($, s, b => {
        prev = b.items.flatMap(i => i.subtasks).find(x => x.id === input['id'])?.agentId
        reply = applyTask(b, input, e.agentId, now)
        return 'error' in reply ? b : reply.board
      }),
    )
    const said = written === undefined || reply === undefined ? { error: tr('err.boardWrite') } : (reply as TaskReply)
    if ('error' in said) return { deny: said.error }
    const { agent, id } = input
    if (typeof agent === 'string' && agent !== '' && typeof id === 'string' && agent !== prev) s.learn?.subtask(agent, id, prev)
    return { result: said.text }
  })

  // The learning loop's tool: list lessons, or record a rule applied or reverted.
  on('tool.call', { tool: LESSON_TOOL }, async ($, e) => {
    const now = await stampNow($)
    if (now !== undefined) await s.learn?.ready(now)
    const text = s.learn && now !== undefined ? s.learn.toolCall(e as unknown as Input, now) : tr('lesson.tool.none')
    return text.startsWith('error:') ? { deny: text } : { result: text }
  })

  on('tool.call', async ($, e, next) => {
    const { tool, agentId: id } = e
    const input = e as unknown as Input
    const actor = id ?? MAIN_ACTOR
    const isMain = id === undefined
    await hydrate($, s)
    // a main-loop call is work done for the request its turn runs; a subagent's calls are its
    // Agent call's, and the board's own tool is not work
    if (isMain && tool !== TASK_TOOL) void quiet(() => updateBoard($, s, markWorked))
    const desc = describeCall(tool, input)
    const startedAt = await stampNow($)
    let source = MAIN_SOURCE
    if (startedAt !== undefined && isMain) {
      change($, s, 'main', m => ({
        ...m,
        chain: tool === 'Agent' ? 0 : m.chain + 1,
        lastTool: tool,
        lastDesc: desc,
        toolCounts: { ...m.toolCounts, [tool]: (m.toolCounts?.[tool] ?? 0) + 1 },
      }))
    } else if (startedAt !== undefined) source = (await quiet(() => noteSubagentCall($, s, id as string, tool, startedAt))) ?? 'subagent'

    // Keys are random so a reload's calls never share one.
    const key = crypto.randomUUID()
    // on the state before the call runs, so that a reload during the call finds it there
    if (startedAt !== undefined && !UNTRACKED.has(tool)) {
      await quiet(() => changed($, s, 'inflight', list => [...list, { key, actor, source, tool, desc, startedAt }]))
    }
    // the shell's directory as the Bash call starts: $.session.cwd() follows a Bash `cd` from the
    // call after it
    const shell = tool === 'Bash' ? ((await quiet(() => $.session.cwd())) ?? s.names.cwd) : s.names.cwd

    let ok = false
    try {
      const out = await next(e)
      ok = out.isError !== true
      if (out.deny === undefined && ok) {
        await quiet(() => recordChange($, s, tool, out.result, actor))
        await quiet(() => recordTasks($, s, tool, input, out.result, id))
      }
      if (out.deny === undefined && tool === 'Bash') await quiet(() => noteBash($, s.git, input['command'], shell, s.names, s.repoCache))
      return out
    } finally {
      change($, s, 'inflight', list => (list.some(f => f.key === key) ? list.filter(f => f.key !== key) : list))
      const endedAt = startedAt === undefined ? undefined : await stampNow($)
      if (startedAt !== undefined && endedAt !== undefined) {
        const ms = Math.max(0, endedAt - startedAt)
        change($, s, 'events', list => addEvent(list, { ts: startedAt, actor, source, isMain, tool, desc, ms, ok }))
        change($, s, 'eventTotal', n => n + 1)
        if (isMain) change($, s, 'main', m => ({ ...m, ok: m.ok + (ok ? 1 : 0), fail: m.fail + (ok ? 0 : 1) }))
      }
      if (!isMain) s.learn?.tool(id as string, ok)
    }
  })

  // ---- turns and prompts -------------------------------------------------

  on('turn.start', async ($, e, next) => {
    await hydrate($, s)
    const now = await stampNow($)
    if (now !== undefined) change($, s, 'main', m => ({ ...m, isRunning: true, runSince: now }))
    // a main-loop turn takes up the requests waiting for it; 2.1.295 raises turn.start for the
    // main loop alone and its input has no agentId, 2.1.300 raises it for subagents too, with one
    if ((e as { agentId?: string }).agentId === undefined) await quiet(() => updateBoard($, s, b => startTurn(b, e.turnId, e.text, now)))
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    await hydrate($, s)
    const now = await stampNow($)
    const actor = e.agentId ?? MAIN_ACTOR
    const model = e.usage?.model
    if (e.agentId === undefined) change($, s, 'main', m => ({ ...m, isRunning: false, ...(model && { model }) }))
    else if (now !== undefined) {
      const c: Completion = { reason: e.reason, durationMs: e.durationMs, ...(e.usage && { usage: e.usage }) }
      await quiet(() => endSubagentTurn($, s, actor, c, e.answer, now))
    }

    // A turn that has ended has no call of its own left running; any still listed lost its
    // finally (a hot reload) and would hold off the stuck warning for good.
    change($, s, 'inflight', list => list.filter(f => f.actor !== actor))

    // a main-loop turn's end closes its requests; an answered one gets what it came to summed up,
    // and so does each plan done since the last answered end
    if (e.agentId === undefined) {
      const answered = e.reason === 'answer' && e.answer.trim() !== ''
      let ending: ReturnType<typeof requestsEnding> = []
      const written = await quiet(() =>
        updateBoard($, s, b => {
          // a request that did nothing (no tool call, no plan) leaves the board before the rest
          const kept = dropIdle(b, e.turnId)
          ending = answered ? requestsEnding(kept, e.turnId) : []
          return closeResults(endTurn(kept, e.turnId, e.reason, now), answered)
        }),
      )
      // a prompt whose item is off the board has no result left to ask about
      if (written) for (const rid of s.asks.keys()) if (!written.items.some(i => i.rid === rid)) s.asks.delete(rid)
      for (const r of ending) {
        void resultLater($, s, r.rid, s.asks.get(r.rid) ?? r.title, e.answer, r.subtasks)
        // a plan may open again and complete later: its prompt is kept for that result
        if (r.subtasks.length === 0) s.asks.delete(r.rid)
      }
      // a rule request the turn left unapplied now waits: the page shows Retry and Cancel
      s.lessons = undefined
      s.learn?.turnEnded()
    }
    if (now !== undefined) flushLessons(s, now)

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    await hydrate($, s)
    change($, s, 'main', m => ({ ...m, chain: 0 }))
    const now = await stampNow($)
    // The person's own prompt opens a request and is the one a correction is read from. A slash
    // command absorbed into a running turn comes as its bare line with no command: the names the
    // person can run tell it; none when they cannot be listed.
    const commands = slashName(e.text) === undefined ? undefined : await quiet(() => $.command.list())
    const typed = (await quiet(() => recordsRequest(e, new Set((commands ?? []).map(c => c.name))))) ?? false

    // candidate lessons and waiting rule requests, as one context string
    const l = s.learn
    let extra: string[] = []
    if (l && now !== undefined) {
      await l.ready(now)
      if (typed) l.prompt(e.text, now)
      // what inject queues and marks injected changes what the page shows
      s.lessons = undefined
      extra = l.inject(now)
    }
    const lessonContext = extra.length > 0 ? [extra.join('\n')] : []

    // Each request the person sends becomes a running item of the task board; the model reads
    // the item's id beside the prompt. A prompt another hook drops takes its item with it.
    const rid = crypto.randomUUID()
    let id: string | undefined
    if (typed) {
      await quiet(() =>
        updateBoard($, s, b => {
          const made = openRequest(b, e.text, e.turnId, now, rid)
          id = made.id
          return made.board
        }),
      )
    }
    if (id === undefined && lessonContext.length === 0) return next(e)
    const out = await next({ ...e, context: [...(e.context ?? []), ...(id === undefined ? [] : [requestContext(id)]), ...lessonContext] })
    if (id === undefined) return out
    if (out.drop !== undefined) {
      await quiet(() => updateBoard($, s, b => ({ ...b, items: b.items.filter(i => i.id !== id) })))
      return out
    }
    // what entered, as another hook may have rewritten it, is all the small model sees; it sums the
    // request up and places it under a topic while the turn runs: nothing waits on it
    const sent = out.text ?? e.text
    s.asks.set(rid, clipInput(sent))
    keepNewest(s.asks, MAX_ASKS)
    void classifyLater($, s, rid, sent)
    return out
  })

  // ---- the pane ----------------------------------------------------------

  // The wheel over the 任務 page scrolls its board within the card while the board is taller
  // than it; over any other page taller than the rows under the pinned title and tab bars it
  // moves the page under them; anywhere else the engine moves its own window.
  on('ui.scroll', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    await hydrate($, s)
    const onBoard = s.tasksWindow !== undefined && s.tasksWindow.max > 0 && s.ui.page === 'tasks'
    const w = onBoard ? s.tasksWindow : s.pageWindow
    if (w === undefined || w.max === 0) return next(e)
    const top = Math.min(w.max, Math.max(0, w.top + e.by))
    if (top === w.top) return {}
    if (onBoard) s.tasksWindow = { ...w, top }
    else s.pageWindow = { ...w, top }
    change($, s, 'ui', u => ({ ...u, [onBoard ? 'taskTop' : 'pageTop']: top }))
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    await hydrate($, s)
    const elements = $.ui.resolve(e)
    const t = await read($, tick)
    const { ui: shown, eventTotal: total, ...kept } = await readHeld($, s)
    const quota = await read($, standbyQuota)
    const frame = await read($, suit)
    // no clock: the last tick's time stands
    const now = (await stampNow($)) ?? t.now
    const view = buildCockpit(kept, now)
    // played once: the first drawing that finds the boot over ends it
    const boot = s.bootAt === undefined ? undefined : bootStage(now - s.bootAt)
    if (boot === undefined) s.bootAt = undefined
    const { page } = shown
    const board = page === 'tasks' ? await readBoard($) : undefined
    s.tasksWindow = undefined
    s.pageWindow = undefined
    // a pane in view with a squad member running (not waiting), booting, or a tasks page whose
    // work moves animates at once, not at the next idle tick
    s.drawnAt = now
    if (boot !== undefined) s.pace?.(BOOT_ANIM_MS)
    else if (view.running.some(a => a.waiting !== true) || (board !== undefined && boardLive(board, now))) s.pace?.(ANIM_MS)
    if (page === 'fleet' || page === 'fleetDetail') s.fleetOn?.(now)
    // no session id: no row is marked as this one
    const sessionId = (await quiet(() => $.session.id())) ?? ''

    const setUi = setUiOf($, s)
    const mode: ChangeMode = shown.changesMode ?? 'session'
    const changed = page === 'changes' || page === 'changeDiff' ? await readChanges($) : undefined
    const commits: CommitsCtx = {
      cwdName: commitRepoName(s.names.cwd, s.names.cwd, s.names.home),
      now,
      startedAt: s.startedAt,
      list: changed && page === 'changes' && mode === 'commits' ? repoList($, s.git, changed, s.names) : undefined,
      ...repoPage($, s.git, shown, commitRepoName(shown.commitRepo ?? '', s.names.cwd, s.names.home)),
      ...commitPresses($, s, setUi, shown),
    }
    const changesView = changed && (await listChanges($, s.git, mode, changed, now, s.names))
    const diffKey = shown.diffKey ?? ''
    const ctx: Ctx = {
      svg: e.surface === 'desktop',
      cols: e.props.bodyColumns,
      rows: e.props.scroll.bodyRows,
      frame: SPINNER[t.n % SPINNER.length] ?? '⠋',
      scan: scanFrame(t.n),
      beat: t.n,
      boot,
      page,
      agentId: shown.agentId,
      paused: shown.paused,
      fresh: shown.paused ? Math.max(0, total - shown.pausedTotal) : 0,
      pageTop: shown.pageTop,
      pageDrawn: (top, max) => {
        s.pageWindow = { top, max }
      },
      go: to => setUi({ page: to }),
      open: (agentId, from) => setUi({ page: 'detail', agentId, detailFrom: from }),
      role: shown.role,
      detailFrom: shown.detailFrom,
      openRole: role => setUi({ page: 'roleDetail', role }),
      pause: () => setUi(u => (u.paused ? { paused: false } : { paused: true, pausedTotal: s.eventTotal })),
      fleet: await read($, fleet),
      herdr: s.fleetEnabled,
      paneId: shown.paneId ?? '',
      sessionId,
      openFleet: paneId => setUi({ page: 'fleetDetail', paneId }),
      jump: paneId => s.fleetJump?.(paneId),
      quota: quota ?? undefined,
      startedAt: s.startedAt,
      suitTick: frame.n,
      deployedAt: frame.deployedAt,
      suitPaused: frame.paused === true,
      // a press holds the suit still or plays it; the drawing it brings stops or starts its frames
      toggleSuit: () => void quiet(() => update($, suit, x => ({ ...x, paused: x.paused !== true }))),
      // the suit animates only while it is drawn and not held still, and reads the quota while drawn
      onStandby: (drawn, ms) => {
        if (!drawn || ms === undefined) stopTimer(s.suitFrames)
        else s.suitOn?.(now, ms)
        if (drawn) s.quotaOn?.(now)
      },
      changes: changesView,
      diff: page === 'changeDiff' ? { key: diffKey, rows: await fileDiff($, s.git, diffKey) } : undefined,
      setChangesMode: to => {
        if (to === 'unpushed') dropUnpushed(s.git)
        setUi({ changesMode: to })
      },
      refreshChanges: () => {
        dropUnpushed(s.git)
        redraw($)
      },
      openDiff: key => setUi({ page: 'changeDiff', diffKey: key }),
      ...(board && {
        tasks: board,
        taskFolds: shown.taskFolds ?? {},
        toggleTask: (id: string, folded: boolean) => setUi(u => ({ taskFolds: { ...keptFolds(u.taskFolds, board), [id]: folded } })),
        taskTop: shown.taskTop,
        scrollTasks: (top: number) => setUi({ taskTop: top }),
        tasksDrawn: (top: number, max: number) => {
          s.tasksWindow = { top, max }
        },
      }),
      commits,
      ...(page === 'lessons' && {
        lessons: await lessonsPage(s, now, sessionId),
        lessonAct: (op: LessonOp, key: string) => void lessonPress($, s, op, key),
      }),
    }
    if (e.surface === 'terminal') return drawCockpit(elements, view, ctx)
    if (e.surface === 'desktop') {
      s.desktopLayout ??= (await quiet(() => $.env.get('JARVIS_DESKTOP_LAYOUT'))) ?? 'native'
      if (s.desktopLayout !== 'cells' && desktopPage(page, ctx)) {
        try {
          return desktopTree(drawDesktop(elements as DesktopUi, view, ctx))
        } catch {
          // the native layout failed: the cell-grid drawing stands in rather than a blank pane
        }
      }
    }
    return desktopTree(drawCockpit(elements, view, ctx) as RenderElement)
  })
}

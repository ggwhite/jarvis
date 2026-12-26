import { atom, read } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { JarvisTaskBoard, JarvisUi } from '../types'
import { quiet } from './host'
import { EMPTY_BOARD, dropEmptyTopics } from './tasks'

// The session's state. What the hooks read and write on every call is also held in memory, so a
// read costs nothing: each change is written to the state at once and in order, without the
// caller waiting. The drawings read it there, and a hot reload starts from it.

const AGENTS = { plugin: 'jarvis', key: 'agents' } as const
const MAIN = { plugin: 'jarvis', key: 'main' } as const
const EVENTS = { plugin: 'jarvis', key: 'events' } as const
const INFLIGHT = { plugin: 'jarvis', key: 'inflight' } as const
const UI = { plugin: 'jarvis', key: 'ui' } as const
const EVENT_TOTAL = { plugin: 'jarvis', key: 'eventTotal' } as const
const TASKS = { plugin: 'jarvis', key: 'tasks' } as const

const agents = atom(AGENTS, [])
const main = atom(MAIN, { model: '', chain: 0, ok: 0, fail: 0, lastTool: '', lastDesc: '', isRunning: false, runSince: 0, toolCounts: {} })
const events = atom(EVENTS, [])
const inflight = atom(INFLIGHT, [])
const ui = atom(UI, { page: 'now', agentId: '', paused: false, pausedTotal: 0, paneId: '' })
const eventTotal = atom(EVENT_TOTAL, 0)
const tasks = atom(TASKS, EMPTY_BOARD)
type State = Pick<EngineInterface, 'state'>

export const createHeld = () => ({
  agents: agents.initial,
  main: main.initial,
  events: events.initial,
  inflight: inflight.initial,
  ui: ui.initial,
  eventTotal: eventTotal.initial,
  tasks: tasks.initial,
  loading: undefined as Promise<void> | undefined,
})
export type Held = ReturnType<typeof createHeld>
type Key = Exclude<keyof Held, 'loading'>

// What a drawing reads; the board apart, so only the 任務 page is drawn again when it changes. The
// events come from memory: the total, written with each of them, has the pane drawn again.
export async function readHeld($: State, held: Held): Promise<Omit<Held, 'tasks' | 'loading'>> {
  return {
    agents: await read($, agents),
    main: await read($, main),
    events: held.events,
    inflight: await read($, inflight),
    ui: await read($, ui),
    eventTotal: await read($, eventTotal),
  }
}

export function readBoard($: State): Promise<JarvisTaskBoard> {
  return read($, tasks)
}

// Reads back what the session already holds, once; every hook that uses it waits for this first.
export function hydrate($: State, held: Held): Promise<void> {
  held.loading ??= (async () => {
    const kept = await quiet(async () => ({ ...(await readHeld($, held)), events: await read($, events), tasks: await readBoard($) }))
    Object.assign(held, kept)
  })()
  return held.loading
}

// Each key's own call: the engine wants a state's name written out where it is set.
function save($: State, held: Held, key: Key): Promise<unknown> {
  switch (key) {
    case 'agents':
      return $.state.set(AGENTS, held.agents)
    case 'main':
      return $.state.set(MAIN, held.main)
    case 'events':
      return $.state.set(EVENTS, held.events)
    case 'inflight':
      return $.state.set(INFLIGHT, held.inflight)
    case 'ui':
      return $.state.set(UI, held.ui)
    case 'eventTotal':
      return $.state.set(EVENT_TOTAL, held.eventTotal)
    case 'tasks':
      return $.state.set(TASKS, held.tasks)
  }
}

// Changes a held value; the same value back, or a change that fails, writes nothing.
export function change<K extends Key>($: State, held: Held, key: K, f: (value: Held[K]) => Held[K]): Held[K] {
  const before = held[key]
  try {
    held[key] = f(before)
  } catch {
    return before
  }
  if (held[key] !== before) void quiet(() => save($, held, key))
  return held[key]
}

// Every write of the board: topics no item points at any more go with it.
export function updateBoard($: State, held: Held, f: (b: JarvisTaskBoard) => JarvisTaskBoard): JarvisTaskBoard {
  return change($, held, 'tasks', b => dropEmptyTopics(f(b)))
}

// `u` with `patch` laid over it; a key patched to undefined is dropped
export const patched = (u: JarvisUi, patch: Partial<JarvisUi>): JarvisUi =>
  Object.fromEntries(Object.entries({ ...u, ...patch }).filter(([, v]) => v !== undefined)) as JarvisUi

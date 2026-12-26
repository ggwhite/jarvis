import { atom, read } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { JarvisTaskBoard, JarvisUi } from '../types'
import { quiet } from './host'
import { EMPTY_BOARD, dropEmptyTopics } from './tasks'

// The session's state. What the hooks read on every call is also held in memory, so a read costs
// nothing. A change is made in memory at once and then written, only over what memory last saw
// there. Another copy of this module may have written since (a hot reload leaves the old one's
// calls to end): the change is then made again on what it left, so neither loses the other's.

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

const INITIAL = {
  agents: agents.initial,
  main: main.initial,
  events: events.initial,
  inflight: inflight.initial,
  ui: ui.initial,
  eventTotal: eventTotal.initial,
  tasks: tasks.initial,
}

export const createHeld = () => ({
  ...INITIAL,
  loading: undefined as Promise<void> | undefined,
  // each key as last seen in the state, and its last write still under way
  seen: {} as Partial<Record<string, Seen>>,
  writing: {} as Partial<Record<string, Promise<unknown>>>,
})
export type Held = ReturnType<typeof createHeld>
type Seen = { value: unknown; version: number }
type Key = Exclude<keyof Held, 'loading' | 'seen' | 'writing'>
const KEYS: readonly Key[] = ['agents', 'main', 'events', 'inflight', 'ui', 'eventTotal', 'tasks']
// how often a change is made again on what another copy wrote meanwhile
const TRIES = 100

// What a drawing reads; the board apart, so only the 任務 page is drawn again when it changes. The
// events come from memory while the total, written with each of them, says it holds the same ones.
export async function readHeld($: State, held: Held): Promise<Omit<Held, 'tasks' | 'loading' | 'seen' | 'writing'>> {
  const total = await read($, eventTotal)
  return {
    agents: await read($, agents),
    main: await read($, main),
    events: total === held.eventTotal ? held.events : await read($, events),
    inflight: await read($, inflight),
    ui: await read($, ui),
    eventTotal: total,
  }
}

export function readBoard($: State): Promise<JarvisTaskBoard> {
  return read($, tasks)
}

// Reads back what the session already holds, once; every hook that uses it waits for this first.
// A read that fails is tried again by the next hook.
export function hydrate($: State, held: Held): Promise<void> {
  held.loading ??= (async () => {
    const all = await quiet(() => Promise.all(KEYS.map(key => look($, held, key))))
    if (all) Object.assign(held, Object.fromEntries(KEYS.map((key, i) => [key, all[i]?.value])))
    else held.loading = undefined
  })()
  return held.loading
}

// What the state holds under `key` now.
async function look($: State, held: Held, key: Key): Promise<Seen> {
  const { value, version } = await stored($, key)
  const seen = { value: value ?? INITIAL[key], version }
  held.seen[key] = seen
  return seen
}

// Each key's own calls: the engine wants a state's name written out where it is used.
function stored($: State, key: Key): Promise<{ value?: unknown; version: number }> {
  switch (key) {
    case 'agents':
      return $.state.get(AGENTS)
    case 'main':
      return $.state.get(MAIN)
    case 'events':
      return $.state.get(EVENTS)
    case 'inflight':
      return $.state.get(INFLIGHT)
    case 'ui':
      return $.state.get(UI)
    case 'eventTotal':
      return $.state.get(EVENT_TOTAL)
    case 'tasks':
      return $.state.get(TASKS)
  }
}

function store($: State, key: Key, next: unknown, ifVersion: number): Promise<{ isSet: boolean; version: number }> {
  const value = next as never
  switch (key) {
    case 'agents':
      return $.state.set(AGENTS, value, { ifVersion })
    case 'main':
      return $.state.set(MAIN, value, { ifVersion })
    case 'events':
      return $.state.set(EVENTS, value, { ifVersion })
    case 'inflight':
      return $.state.set(INFLIGHT, value, { ifVersion })
    case 'ui':
      return $.state.set(UI, value, { ifVersion })
    case 'eventTotal':
      return $.state.set(EVENT_TOTAL, value, { ifVersion })
    case 'tasks':
      return $.state.set(TASKS, value, { ifVersion })
  }
}

// Changes a value, in memory before it returns. The same value back writes nothing, once the state
// is seen to hold no more than memory does. Resolves what the state holds then; rejects when the
// change fails or the state refuses it. With no later write under way memory holds what the state
// does.
export async function changed<K extends Key>($: State, held: Held, key: K, f: (value: Held[K]) => Held[K]): Promise<Held[K]> {
  const before = held[key]
  const next = f(before)
  held[key] = next
  const put = async () => {
    let seen = held.seen[key] ?? (await look($, held, key))
    if (next === before) {
      const known = seen
      seen = await look($, held, key)
      if (seen.version === known.version) seen = held.seen[key] = known
    }
    for (let i = 0; i < TRIES; i++) {
      const value = seen.value === before ? next : f(seen.value as Held[K])
      if (value === seen.value) return value
      const { isSet, version } = await store($, key, value, seen.version)
      if (isSet) {
        held.seen[key] = { value, version }
        return value
      }
      seen = await look($, held, key)
    }
    throw new Error(`state ${key}: written over ${TRIES} times`)
  }
  const writing = held.writing[key]?.then(put, put) ?? put()
  held.writing[key] = writing
  try {
    return (await writing) as Held[K]
  } finally {
    if (held.writing[key] === writing) {
      delete held.writing[key]
      held[key] = (held.seen[key]?.value ?? before) as Held[K]
    }
  }
}

// The same for a caller that does not wait: a change that fails is left out.
export function change<K extends Key>($: State, held: Held, key: K, f: (value: Held[K]) => Held[K]): void {
  void quiet(() => changed($, held, key, f))
}

// Every write of the board: topics no item points at any more go with it.
export function updateBoard($: State, held: Held, f: (b: JarvisTaskBoard) => JarvisTaskBoard): Promise<JarvisTaskBoard> {
  return changed($, held, 'tasks', b => dropEmptyTopics(f(b)))
}

// `u` with `patch` laid over it; a key patched to undefined is dropped
export const patched = (u: JarvisUi, patch: Partial<JarvisUi>): JarvisUi =>
  Object.fromEntries(Object.entries({ ...u, ...patch }).filter(([, v]) => v !== undefined)) as JarvisUi

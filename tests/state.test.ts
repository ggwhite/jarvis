import { expect, test } from 'claude-code/testing'

import { register } from '../hooks/register'
import { change, changed, createHeld, hydrate, rehydrate } from '../hooks/state'
import type { JarvisAgent, JarvisEvent, JarvisTaskBoard } from '../types'

// The state as the engine keeps it: a write with a version that no longer stands is not made.
const host = () => {
  const kept = new Map<string, { value: unknown; version: number }>()
  const fails = { reads: 0, writes: 0 }
  const lasting = new Map<string, string | undefined>()
  const $ = {
    state: {
      get: async (ref: { key: string }) => {
        if (fails.reads > 0) {
          fails.reads--
          throw new Error('read refused')
        }
        return kept.get(ref.key) ?? { value: undefined, version: 0 }
      },
      set: async (ref: { key: string }, value: unknown, options: { ifVersion?: number; lasts?: string } = {}) => {
        // the engine refuses a kept value past this size
        if (options.lasts !== undefined && JSON.stringify(value).length > 100_000) throw new Error('kept value too large')
        if (fails.writes > 0) {
          fails.writes--
          throw new Error('write refused')
        }
        const version = kept.get(ref.key)?.version ?? 0
        if (options.ifVersion !== undefined && options.ifVersion !== version) return { isSet: false, version }
        kept.set(ref.key, { value, version: version + 1 })
        lasting.set(ref.key, options.lasts)
        return { isSet: true, version: version + 1 }
      },
    },
  } as never
  const descs = () => ((kept.get('events')?.value ?? []) as JarvisEvent[]).map(e => e.desc)
  return { $, kept, lasting, fails, descs }
}
const ev = (desc: string): JarvisEvent => ({ ts: 1, actor: 'main', source: 'main', isMain: true, tool: 'Read', desc, ms: 1, ok: true })
const adds = (desc: string) => (list: JarvisEvent[]) => [...list, ev(desc)]

test('two copies of the module, as after a hot reload, keep what each other wrote', async () => {
  const { $, descs } = host()
  const old = createHeld()
  const next = createHeld()
  await Promise.all([hydrate($, old), hydrate($, next)])
  await changed($, next, 'events', adds('after the reload'))
  await changed($, old, 'events', adds('an old call ends'))
  await changed($, next, 'events', adds('the next call'))
  expect(descs()).toEqual(['after the reload', 'an old call ends', 'the next call'])
  expect(next.events.map(e => e.desc)).toEqual(descs())
})

test('a change shows in memory at once, and changes not waited for are all written, in order', async () => {
  const { $, descs } = host()
  const held = createHeld()
  await hydrate($, held)
  change($, held, 'events', adds('1'))
  change($, held, 'events', adds('2'))
  expect(held.events.map(e => e.desc)).toEqual(['1', '2'])
  await changed($, held, 'events', adds('3'))
  expect(descs()).toEqual(['1', '2', '3'])
})

test('a read that fails is tried again, and what the state holds is not written over', async () => {
  const { $, kept, fails, descs } = host()
  kept.set('events', { value: [ev('kept')], version: 4 })
  const held = createHeld()
  fails.reads = 1
  await hydrate($, held)
  await changed($, held, 'events', adds('new'))
  expect(descs()).toEqual(['kept', 'new'])
  await hydrate($, held)
  expect(held.events.map(e => e.desc)).toEqual(['kept', 'new'])
})

test('a refused write rejects and leaves memory as the state is; a later one still lands', async () => {
  const { $, fails, descs } = host()
  const held = createHeld()
  await hydrate($, held)
  await changed($, held, 'events', adds('1'))
  fails.writes = 1
  const refused = await changed($, held, 'events', adds('2')).then(() => 'written', () => 'rejected')
  expect(refused).toBe('rejected')
  expect(held.events.map(e => e.desc)).toEqual(['1'])
  await changed($, held, 'events', adds('3'))
  expect(descs()).toEqual(['1', '3'])
})

test('a change with nothing to do in old memory is made on what another copy wrote', async () => {
  const { $, kept, descs } = host()
  const old = createHeld()
  const next = createHeld()
  await Promise.all([hydrate($, old), hydrate($, next)])
  await changed($, old, 'events', adds('running'))
  const finish = (list: JarvisEvent[]) => (list.some(e => e.desc === 'running') ? list.map(e => ({ ...e, desc: 'done' })) : list)
  await changed($, next, 'events', finish)
  expect(descs()).toEqual(['done'])
  // with nothing to do there either, nothing is written
  const version = kept.get('events')?.version
  await changed($, next, 'events', finish)
  expect(kept.get('events')?.version).toBe(version)
})

test('one write lands among many of another copy', async () => {
  const { $, descs } = host()
  const old = createHeld()
  const next = createHeld()
  await Promise.all([hydrate($, old), hydrate($, next)])
  const many = Array.from({ length: 30 }, (_, i) => changed($, old, 'events', adds(`old ${i}`)))
  await Promise.all([...many, changed($, next, 'events', adds('new'))])
  expect(descs()).toHaveLength(31)
})

test('the hooks of a new copy act on the item and the subagent the old copy added after it had read', async () => {
  const { $, kept } = host()
  const engine = Object.assign($, {
    clock: { now: async () => 1_000_000 },
    agent: { list: async () => [] },
    ui: { panes: async () => [] },
  })
  type Hook = (engine: unknown, e: unknown, next: () => Promise<unknown>) => Promise<{ deny?: string }>
  const copy = () => {
    const hooks = new Map<string, Hook>()
    const on = (event: string, matcher: { tool?: string } | Hook, hook?: Hook) =>
      typeof matcher === 'function' ? hooks.set(event, matcher) : hook && hooks.set(`${event} ${matcher.tool ?? ''}`, hook)
    register(on as never, {} as never)
    return (event: string, e: unknown, out: unknown = {}) => hooks.get(event)!(engine, e, async () => out)
  }
  const TASK = 'tool.call mcp__jarvis__task'
  const old = copy()
  const next = copy()
  await old(TASK, { op: 'list' })
  await next(TASK, { op: 'list' })
  await old(TASK, { op: 'add', item: 'A' })
  await old('agent.spawn', { subagentType: 'worker', description: 'd', prompt: 'p' }, { agentId: 'a1', model: 'claude-opus-5-5' })
  expect((await next(TASK, { op: 'update', id: '1', status: 'completed' })).deny).toBeUndefined()
  await next('turn.complete', { agentId: 'a1', answer: 'ok', durationMs: 5, reason: 'answer', turnId: 't' })
  expect((kept.get('tasks')?.value as JarvisTaskBoard).items.map(i => i.status)).toEqual(['completed'])
  expect((kept.get('agents')?.value as JarvisAgent[]).map(a => a.status)).toEqual(['done'])
})

test('a value too large to last with the transcript is still written, and lasts again once it fits', async () => {
  const { $, lasting, descs } = host()
  const held = createHeld()
  await hydrate($, held)
  await changed($, held, 'events', adds('x'.repeat(100_001)))
  expect(descs()).toHaveLength(1)
  expect(lasting.get('events')).toBeUndefined()
  await changed($, held, 'events', () => [ev('small')])
  expect(descs()).toEqual(['small'])
  expect(lasting.get('events')).toBe('transcript')
})

test('a conversation swapped for another: memory drops what the engine has emptied', async () => {
  const { $, kept } = host()
  const held = createHeld()
  await hydrate($, held)
  await changed($, held, 'events', adds('the old conversation'))
  kept.clear()
  await rehydrate($, held)
  expect(held.events).toEqual([])
})

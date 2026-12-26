import { expect, test } from 'claude-code/testing'

import { change, changed, createHeld, hydrate } from '../hooks/state'
import type { JarvisEvent } from '../types'

// The state as the engine keeps it: a write with a version that no longer stands is not made.
const host = () => {
  const kept = new Map<string, { value: unknown; version: number }>()
  const fails = { reads: 0, writes: 0 }
  const $ = {
    state: {
      get: async (ref: { key: string }) => {
        if (fails.reads > 0) {
          fails.reads--
          throw new Error('read refused')
        }
        return kept.get(ref.key) ?? { value: undefined, version: 0 }
      },
      set: async (ref: { key: string }, value: unknown, options: { ifVersion?: number } = {}) => {
        if (fails.writes > 0) {
          fails.writes--
          throw new Error('write refused')
        }
        const version = kept.get(ref.key)?.version ?? 0
        if (options.ifVersion !== undefined && options.ifVersion !== version) return { isSet: false, version }
        kept.set(ref.key, { value, version: version + 1 })
        return { isSet: true, version: version + 1 }
      },
    },
  } as never
  const descs = () => ((kept.get('events')?.value ?? []) as JarvisEvent[]).map(e => e.desc)
  return { $, kept, fails, descs }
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

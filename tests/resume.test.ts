import { describe, expect, test } from 'claude-code/testing'

import { register } from '../hooks/register'
import { TASK_TOOL } from '../hooks/tasks'
import type { JarvisAgent, JarvisChange, JarvisEvent, JarvisMain, JarvisTaskBoard } from '../types'
import { complete, engine, spawnInput } from './helpers'

// What a resumed conversation had: the engine puts each value written with `lasts` back itself,
// before session.start or after classic.SessionStart, and has emptied every other one.
const KEPT = ['agents', 'main', 'events', 'eventTotal', 'tasks', 'changes']

const agent = (over: Partial<JarvisAgent> = {}): JarvisAgent => ({
  id: 'old-1',
  type: 'worker',
  description: 'fix the parser',
  model: 'claude-haiku-5-5',
  status: 'done',
  tool: '',
  runStartedAt: 0,
  lastSeenAt: 5,
  doneMs: 5,
  endedAt: 5,
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  ...over,
})
const event = (desc: string): JarvisEvent => ({ ts: 1, actor: 'main', source: 'main', isMain: true, tool: 'Read', desc, ms: 1, ok: true })
const board = (over: Partial<JarvisTaskBoard['items'][number]> = {}): JarvisTaskBoard => ({
  items: [{ id: '3', title: 'the old request', status: 'completed', subtasks: [], nextSub: 1, origin: 'request', key: 'the old request', ...over }],
  nextItem: 4,
})
const main: JarvisMain = { model: 'claude-opus-5-5', chain: 0, ok: 2, fail: 0, lastTool: 'Read', lastDesc: 'a.ts', isRunning: true, runSince: 9, toolCounts: { Read: 2 } }


type Hook = (engine: unknown, e: unknown, next: ((e: unknown) => Promise<unknown>) & { origin?: { plugin: string } }) => Promise<{ deny?: string; result?: unknown }>

// The mod's hooks over a state that acts as the engine's does over a resume (seen on 2.1.358):
// emptied before classic.SessionStart, versions going on, each kept value then written back by
// the engine itself. `files` are the ones on the disk.
const session = (files: string[] = []) => {
  const at = new Map<string, { value: unknown; version: number }>()
  const hooks = new Map<string, Hook>()
  const raise = (event: string, e: unknown, origin: string, end: (e: unknown) => unknown): Promise<{ deny?: string; result?: unknown }> =>
    hooks.get(event)!($, e, Object.assign(async (x: unknown) => end(x), { origin: { plugin: origin } }))
  const write = async (origin: string, ref: { key: string }, value: unknown, options: { ifVersion?: number } = {}) => {
    const put = (e: { value: unknown }) => {
      const version = at.get(ref.key)?.version ?? 0
      if (options.ifVersion !== undefined && options.ifVersion !== version) return { value: { isSet: false, version } }
      at.set(ref.key, { value: e.value, version: version + 1 })
      return { value: { isSet: true, version: version + 1 } }
    }
    const e = { plugin: 'jarvis', key: ref.key, value }
    const out = (await (KEPT.includes(ref.key) ? raise('state.set', e, origin, put as never) : put(e))) as ReturnType<typeof put>
    return out.value
  }
  const $ = {
    state: {
      get: async (ref: { key: string }) => at.get(ref.key) ?? { value: undefined, version: 0 },
      set: (ref: { key: string }, value: unknown, options?: { ifVersion?: number }) => write('jarvis', ref, value, options),
    },
    clock: { now: async () => 1_000_000 },
    agent: { list: async () => [] },
    ui: { panes: async () => [], invalidate: async () => undefined },
    fs: {
      stat: async (path: string) => {
        if (!files.includes(path)) throw new Error('ENOENT')
        return { kind: 'file', size: 1, mtimeMs: 1 }
      },
    },
  }
  const on = (event: string, matcher: { tool?: string } | Hook, hook?: Hook) =>
    typeof matcher === 'function' ? hooks.set(event, matcher) : hook && hooks.set(matcher.tool === undefined ? event : `${event} ${matcher.tool}`, hook)
  register(on as never, {} as never)
  return {
    held: <T>(key: string) => at.get(key)?.value as T,
    begins: (source: string) => raise('classic.SessionStart', { source }, 'engine', () => ({})),
    // what stood in the old conversation goes, as on /resume
    empties: () => at.forEach((v, key) => at.set(key, { value: undefined, version: v.version })),
    putBack: (key: string, value: unknown) => write('engine', { key }, value),
    task: async (input: Record<string, unknown>) => String((await raise(`tool.call ${TASK_TOOL}`, input, 'engine', () => ({}))).result),
    reads: (path: string) => raise('tool.call', { tool: 'Read', file_path: path }, 'engine', () => ({ result: {} })),
    turnStarts: () => raise('turn.start', { turnId: 't-new', text: 'hi' }, 'engine', () => ({})),
  }
}

describe('a resumed conversation', () => {
  test('what the pane shows is written to last with the transcript; what a process owns is not', async ($, on) => {
    // ahead of the engine's own answer to every tool
    on('tool.call', { tool: 'Edit' }, async () => ({
      result: { filePath: '/w/a', oldString: 'a', newString: 'b', originalFile: 'a', structuredPatch: [], userModified: false, replaceAll: false } as never,
    }))
    engine(on)
    const lasting = new Map<string, unknown>()
    on('state.set', async (_$, e, next) => {
      const w = e as { plugin: string; key: string; lasts?: string }
      if (w.plugin === 'jarvis') lasting.set(w.key, w.lasts)
      return next(e)
    })
    await $.session.start({ cwd: '/tmp', surface: 'terminal', isInteractive: true })
    await $.agent.spawn(spawnInput('look', 'Explore'))
    await $.tool.call({ tool: 'Edit', file_path: '/w/a', old_string: 'a', new_string: 'b' } as never)
    await $.tool.call({ tool: TASK_TOOL, op: 'add', item: 'A' } as never)
    await $.turn.complete(complete('agent-1'))
    expect(KEPT.filter(k => lasting.get(k) !== 'transcript')).toEqual([])
    expect(lasting.get('inflight')).toBeUndefined()
  })

  for (const first of ['the values', 'SessionStart']) {
    test(`shows what it had and nothing of the one before it; ${first} first`, async () => {
      const s = session()
      await s.task({ op: 'add', item: 'of another conversation' })
      await s.reads('/w/another.ts')
      s.empties()
      const back = async () => {
        await s.putBack('tasks', board())
        await s.putBack('agents', [agent()])
        await s.putBack('events', [event('old.ts')])
        await s.putBack('eventTotal', 7)
        await s.putBack('changes', [{ path: '/w/a', repo: null, actors: ['main'], seq: 0, touches: 1, orig: '' }])
      }
      if (first === 'the values') await back()
      await s.begins('resume')
      if (first === 'SessionStart') await back()
      const list = await s.task({ op: 'list', all: true })
      expect(list).toContain('3 the old request')
      expect(list).not.toContain('another')
      expect(s.held<JarvisAgent[]>('agents').map(a => a.description)).toEqual(['fix the parser'])
      expect(s.held<JarvisChange[]>('changes')).toHaveLength(1)
      // what comes next is added to it
      await s.reads('/w/new.ts')
      await s.task({ op: 'add', item: 'next' })
      expect(s.held<JarvisEvent[]>('events').map(e => e.desc)).toEqual(['old.ts', 'new.ts'])
      expect(s.held<number>('eventTotal')).toBe(8)
      expect(await s.task({ op: 'list', all: true })).toContain('4 next')
    })
  }

  test('one that kept nothing starts empty, not with what the conversation before it had', async () => {
    const s = session()
    await s.task({ op: 'add', item: 'of another conversation' })
    s.empties()
    await s.begins('resume')
    expect(await s.task({ op: 'list', all: true })).toBe('任務看板是空的。')
  })

  test('nothing is left running: the process that ran it is gone', async () => {
    const s = session()
    await s.putBack('agents', [agent({ id: 'old-2', status: 'running', tool: 'Bash', endedAt: 0, waiting: true }), agent()])
    await s.putBack('main', main)
    await s.putBack('tasks', board({ status: 'in_progress', turnId: 't-old' }))
    const [lost, done] = s.held<JarvisAgent[]>('agents')
    expect(lost).toMatchObject({ status: 'stale', tool: '' })
    expect(lost?.waiting).toBeUndefined()
    expect(done?.status).toBe('done')
    expect(s.held<JarvisMain>('main')).toMatchObject({ isRunning: false, ok: 2 })
    const [item] = s.held<JarvisTaskBoard>('tasks').items
    expect(item?.status).toBe('pending')
    expect(item?.turnId).toBeUndefined()
    // the mod's own writes are left as they are
    await s.turnStarts()
    expect(s.held<JarvisMain>('main').isRunning).toBe(true)
  })

  test("a changed file whose cached original is gone is compared with git's, one still there is kept", async () => {
    const s = session(['/tmp/c/here.orig'])
    const change = (path: string, orig: string) => ({ path, repo: '/w', actors: ['main'], seq: 0, touches: 1, orig })
    await s.putBack('changes', [change('/w/a', '/tmp/c/here.orig'), change('/w/b', '/tmp/c/gone.orig'), change('/w/c', '/dev/null')])
    expect(s.held<JarvisChange[]>('changes').map(c => c.orig)).toEqual(['/tmp/c/here.orig', '', '/dev/null'])
  })

  test('a value of another shape is not taken: the page starts empty', async () => {
    const s = session()
    await s.putBack('agents', { broken: true })
    await s.putBack('tasks', 'x')
    expect(s.held('agents')).toEqual([])
    expect(await s.task({ op: 'list', all: true })).toBe('任務看板是空的。')
  })
})

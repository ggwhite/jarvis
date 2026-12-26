// The benchmark: what a person waits for, or what runs all the time, driven through the engine's
// own events only, so the same file measures any version of the mod. `run.sh` runs it.
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { mock, test } from 'claude-code/testing'

import { complete, drawOn, pressOn, spawnInput } from './helpers'

const HOME = '/bench'
const SESSION = 'bench-session'
const NOW = new Date(2026, 5, 15, 12).getTime()
const DAY = 86_400_000
const TASK = 'mcp__jarvis__task'

// a session at its limits: 50 subagents, 200 calls, a board of 50 items of 10 subtasks
const AGENTS = 50
const RUNNING = 5
const EVENTS = 200
const ITEMS = 50
const SUBTASKS = 10
// two months of ledger: the size and shape of a real one (about 2700 rows in 270 files)
const LEDGER_DAYS = 45
const FILES_PER_DAY = 6
const ROWS_PER_FILE = 10
const LESSON_FILES = 18

const pad = (n: number) => String(n).padStart(2, '0')
const dayOf = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const TYPES = ['Explore', 'worker', 'verifier', 'clerk', 'general-purpose', 'fork']
const MODELS = ['claude-haiku-5-5', 'claude-opus-5-5', 'claude-sonnet-5-5']

type Entry = { name: string; kind: 'file' | 'dir'; size: number; mtimeMs: number }
type Disk = { files: Map<string, string>; dirs: Map<string, Entry[]>; reads: number; lists: number }

const ledger = (): Disk => {
  const files = new Map<string, string>()
  let n = 0
  for (let d = 0; d < LEDGER_DAYS; d++) {
    const at = NOW - (d + 1) * DAY
    for (let f = 0; f < FILES_PER_DAY; f++) {
      let text = ''
      for (let r = 0; r < ROWS_PER_FILE; r++) {
        n += 1
        const type = TYPES[n % TYPES.length]
        const model = MODELS[n % MODELS.length] ?? ''
        text += `${JSON.stringify({
          v: 1, id: `row-${n}`, session: `s-${d}-${f}`, project: `project-${n % 7}`, at: at + n * 1000, type, model,
          family: model.split('-')[1], background: n % 2 === 0, desc: `synthetic dispatch number ${n} with a description of common length`,
          promptLen: 1200, doneAt: at + n * 1000 + 60_000, durationMs: 60_000, reason: n % 17 === 0 ? 'error' : 'answer',
          tokens: { in: 900, out: 2100, cr: 90_000, cw: 12_000 }, cost: 0.12, tools: n % 9, toolErrors: n % 5 === 0 ? 3 : 0,
          ...(type === 'verifier' ? { verdict: n % 4 === 0 ? 'fail' : 'pass' } : {}),
        })}\n`
      }
      files.set(`${HOME}/.claude/jarvis/ledger/${dayOf(at)}/s-${d}-${f}.jsonl`, text)
    }
  }
  for (let f = 0; f < LESSON_FILES; f++) {
    const type = TYPES[f % TYPES.length]
    const family = ['haiku', 'opus', 'sonnet'][f % 3]
    const key = `${['tiny', 'tool-errors', 'error-end'][f % 3]}:${type}:${family}`
    const at = NOW - (20 - f) * DAY
    const kinds = [{ kind: 'approve' }, { kind: 'memory', memoryId: f + 1 }, { kind: 'applied', file: 'rules.md' }]
    files.set(
      `${HOME}/.claude/jarvis/lessons/l-${f}.jsonl`,
      kinds.map((k, i) => `${JSON.stringify({ key, at: at + i, session: `l-${f}`, ...k })}\n`).join(''),
    )
  }
  return { files, dirs: new Map(), reads: 0, lists: 0 }
}

// a directory's entries, worked out once and dropped by a write
const entriesOf = (disk: Disk, dir: string): Entry[] => {
  const hit = disk.dirs.get(dir)
  if (hit) return hit
  const out = new Map<string, Entry>()
  for (const [path, text] of disk.files) {
    if (!path.startsWith(`${dir}/`)) continue
    const rest = path.slice(dir.length + 1)
    const i = rest.indexOf('/')
    const name = i < 0 ? rest : rest.slice(0, i)
    out.set(name, i < 0 ? { name, kind: 'file', size: text.length, mtimeMs: NOW } : { name, kind: 'dir', size: 0, mtimeMs: 0 })
  }
  const list = [...out.values()]
  disk.dirs.set(dir, list)
  return list
}

const engine = (on: On, disk: Disk) => {
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, { HOME, JARVIS_LANG: 'en' })
  let seq = 0
  on('session.start', async (_$, e) => ({ cwd: e.cwd }))
  on('session.id', async () => ({ value: SESSION }))
  on('classic.SessionStart', async () => ({}))
  on('agent.spawn', async () => ({ model: MODELS[seq % 3] ?? '', agentId: `agent-${++seq}` }))
  on('agent.list', async () => ({
    value: Array.from({ length: RUNNING }, (_, i) => ({ id: `agent-${AGENTS - i}`, status: 'running', type: 'worker', description: 'd' })) as never,
  }))
  on('tool.register', async (_$, e) => ({ value: { tool: `mcp__jarvis__${e.name}` } }))
  on('turn.complete', async (_$, e) => ({ text: e.answer }))
  on('tool.call', async () => ({ result: {} as never }))
  on('prompt.submit', async (_$, e) => ({ text: e.text }))
  on('model.complete', async () => ({
    value: { isAnswered: false, reason: 'empty-reply', usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
  }))
  on('ui.panes', async () => ({ value: [{ id: 'jarvis', title: 'Jarvis', isShown: true, isFocused: false, isPlaced: true }] }))
  on('fs.read', async (_$, e) => {
    disk.reads += 1
    const t = disk.files.get(e.path)
    if (t === undefined) throw new Error('ENOENT')
    return { value: t }
  })
  on('fs.write', async (_$, e) => {
    disk.files.set(e.path, e.text)
    disk.dirs.clear()
    return { value: undefined as void }
  })
  on('fs.stat', async (_$, e) => {
    const t = disk.files.get(e.path)
    if (t === undefined) throw new Error('ENOENT')
    return { value: { kind: 'file' as const, size: t.length, mtimeMs: NOW, isLink: false } }
  })
  on('fs.list', async (_$, e) => {
    disk.lists += 1
    const list = entriesOf(disk, e.path)
    if (list.length === 0) throw new Error('ENOENT')
    return { value: list as never }
  })
  return clock
}

// every write of the mod's own state: each one that a shown pane read draws it again
const writes = (on: On) => {
  const n = { get: 0, set: 0 }
  on('state.get', async (_$, _e, next) => {
    n.get += 1
    return next(_e)
  })
  on('state.set', async (_$, _e, next) => {
    n.set += 1
    return next(_e)
  })
  return n
}

const ms = () => performance.now()

// the best and the middle of `n` runs: the best is the steadiest figure on a busy machine;
// `between` runs after each, untimed
const measure = async (n: number, f: (i: number) => Promise<unknown>, between?: () => Promise<unknown>) => {
  const all: number[] = []
  for (let i = 0; i < n; i++) {
    const t = ms()
    await f(i)
    all.push(ms() - t)
    await between?.()
  }
  all.sort((a, b) => a - b)
  return { best: all[0] ?? 0, median: all[Math.floor(n / 2)] ?? 0 }
}

const report = (name: string, r: { best: number; median: number }, extra: Record<string, number> = {}) =>
  console.log(`bench ${JSON.stringify({ name, best: +r.best.toFixed(3), median: +r.median.toFixed(3), ...extra })}`)

const start = ($: Engine) => $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true } as never)

const fill = async ($: Engine) => {
  for (let i = 1; i <= AGENTS; i++) await $.agent.spawn(spawnInput(`job ${i} with a fairly long description`, TYPES[i % TYPES.length] ?? '', `tu-${i}`))
  for (let i = 1; i <= AGENTS - RUNNING; i++) await $.turn.complete(complete(`agent-${i}`, { usage: { input_tokens: 900, output_tokens: 300, cache_read_input_tokens: 9, cache_creation_input_tokens: 9, model: MODELS[i % 3] } }) as never)
  for (let i = 0; i < EVENTS; i++) {
    await $.tool.call({ tool: 'Read', file_path: `/repo/src/file-${i}.ts`, ...(i % 4 === 0 ? {} : { agentId: `agent-${(i % AGENTS) + 1}` }) } as never)
  }
  for (let i = 1; i <= ITEMS; i++) {
    const subtasks = Array.from({ length: SUBTASKS }, (_, j) => `subtask ${i}.${j + 1} of the board`)
    await $.tool.call({ tool: TASK, op: 'add', item: `item ${i} on a busy board`, subtasks } as never)
  }
  // fold nothing away: a done item hides its subtasks
  await $.tool.call({ tool: TASK, op: 'update', id: `${ITEMS}.1`, status: 'in_progress' } as never)
}

test('session start with a two-month ledger', { timeoutMs: 300_000 }, async ($, on) => {
  const disk = ledger()
  const clock = engine(on, disk)
  // a start again in the same process (a hot reload, a resume) loads the ledger anew
  // each start's background work ends before the next one begins
  const settle = async () => {
    await clock.advance(10)
    await new Promise(done => setTimeout(done, 100))
  }
  await start($)
  await settle()
  disk.reads = disk.lists = 0
  report('session start', await measure(5, () => start($), settle), { reads: disk.reads / 5, lists: disk.lists / 5 })
  // the longest wait: a prompt sent at once, which needs the ledger read
  const both = async (i: number) => {
    await start($)
    await $.prompt.submit({ text: `please do thing ${i}`, origin: { kind: 'composer' } } as never)
  }
  report('session start and a prompt at once', await measure(5, both, settle))
})

test('a busy session', { timeoutMs: 300_000 }, async ($, on) => {
  const disk = ledger()
  const clock = engine(on, disk)
  const n = writes(on)
  await start($)
  await fill($)

  for (const [name, key] of [['now', 'now'], ['events', 'log'], ['stats', 'stats'], ['tasks', 'tasks'], ['lessons', 'lessons'], ['changes', 'changes']] as const) {
    await pressOn($, 'terminal', `tab-${key}`)
    await drawOn($, 'terminal', 45, 100)
    report(`draw ${name}`, await measure(15, () => drawOn($, 'terminal', 45, 100)))
  }
  await pressOn($, 'terminal', 'tab-now')
  await drawOn($, 'terminal')

  const per = async (name: string, runs: number, f: (i: number) => Promise<unknown>) => {
    n.get = n.set = 0
    const r = await measure(runs, f)
    report(name, r, { stateGets: Math.round(n.get / runs), stateSets: Math.round(n.set / runs) })
  }
  await per('tool call, main loop', 40, i => $.tool.call({ tool: 'Read', file_path: `/repo/m${i}.ts` } as never))
  await per('tool call, subagent', 40, i => $.tool.call({ tool: 'Read', file_path: `/repo/s${i}.ts`, agentId: `agent-${AGENTS}` } as never))
  await per('prompt submit', 10, i => $.prompt.submit({ text: `please do thing ${i}`, origin: { kind: 'composer' } } as never))
  await per('animation tick', 20, () => clock.advance(500))
  disk.reads = disk.lists = 0
  report('one minute of ticks, ledger read again', await measure(3, () => clock.advance(60_000)), { reads: Math.round(disk.reads / 3), lists: Math.round(disk.lists / 3) })
})

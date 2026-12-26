import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { describe, expect, mock, test } from 'claude-code/testing'

import { TABS } from '../hooks/cockpit'
import type { Seg } from '../hooks/cockpit'
import { setLocale } from '../hooks/i18n'
import { BOOT_MS, IDLE_MS, THEME } from '../hooks/jarvis'
import { LOAD_MS } from '../hooks/learn'
import { type DispatchRow, type HealthRow, encodeRows, ledgerFile, lessonsFile } from '../hooks/ledger'
import { dayKey } from '../hooks/values'
import { type Lesson, decodeEvents, encodeEvents } from '../hooks/lessons'
import { actSeg, lessonRows } from '../hooks/lessonsView'
import type { LessonsView } from '../hooks/lessonsView'
import { HAIKU, all, drawOn, textOf } from './helpers'
import type { Node } from './helpers'

// The Lessons tab: dispatch health and the lessons with their presses.

const HOME = '/h'
const DAY = 86_400_000
// local noon, so the day key never depends on the time zone
const NOW = new Date(2026, 9, 15, 12).getTime()
const SESSION = 'sess-1'
const KEY = 'tiny:Explore:haiku'

// the tab's lines, each press after its line as its `[Label]`
const lessonsLines = (v: LessonsView, cols: number): Seg[][] =>
  lessonRows(v, cols).map(r => [...r.segs, ...r.acts.flatMap(a => [{ t: ' ' }, actSeg(a)])])

const text = (line: readonly Seg[]): string => line.map(s => s.t).join('')
const texts = (lines: readonly (readonly Seg[])[]): string[] => lines.map(text)

const health = (over: Partial<HealthRow> = {}): HealthRow => ({
  type: 'Explore',
  family: 'haiku',
  runs: 10,
  medianMs: 12_000,
  p90Ms: 40_000,
  meanTokens: 25_000,
  flagRate: 0.1,
  topFlag: 'tiny',
  ...over,
})

const lesson = (over: Partial<Lesson> = {}): Lesson => ({
  key: KEY,
  kind: 'tiny',
  type: 'Explore',
  family: 'haiku',
  state: 'candidate',
  strikes: 2,
  evidence: [{ at: NOW - DAY, project: 'proj', desc: 'find the config', detail: 'tools 1' }],
  muted: 0,
  ...over,
})

const view = (over: Partial<LessonsView> = {}): LessonsView => ({ health: [], lessons: [], ledgerPath: `${HOME}/.claude/jarvis/ledger`, session: SESSION, ...over })

const en = (f: () => void | Promise<void>) => async () => {
  setLocale('en')
  try {
    await f()
  } finally {
    setLocale('zh-TW')
  }
}

describe('lessons lines', () => {
  test(
    'nothing recorded: the empty text and the ledger path',
    en(() => {
      const out = texts(lessonsLines(view(), 80)).join('\n')
      expect(out).toContain('No dispatches recorded yet')
      expect(out).toContain(`${HOME}/.claude/jarvis/ledger`)
    }),
  )

  test(
    'a health row at a 20% flag rate is drawn in the error color; below it is not',
    en(() => {
      const lines = lessonsLines(view({ health: [health({ type: 'worker', flagRate: 0.2 }), health({ type: 'clerk', flagRate: 0.19 })] }), 80)
      const row = (type: string) => lines.find(l => text(l).trimStart().startsWith(type))!
      expect(row('worker').some(s => s.color === THEME.error && s.t.includes('20%'))).toBe(true)
      expect(row('clerk').some(s => s.color === THEME.error)).toBe(false)
    }),
  )

  test(
    'a candidate shows its strikes, evidence and the Approve and Reject presses',
    en(() => {
      const out = texts(lessonsLines(view({ lessons: [lesson()] }), 80)).join('\n')
      expect(out).toContain(KEY)
      expect(out).toContain('2×')
      expect(out).toContain('find the config')
      expect(out).toContain('[Approve]')
      expect(out).toContain('[Reject]')
    }),
  )

  test(
    'approved: waiting has Retry and Cancel, a memory error has Retry, requested here reads only, and one not requested here has Retry here and Cancel in any session',
    en(() => {
      const of = (l: Partial<Lesson>) => texts(lessonsLines(view({ lessons: [lesson({ state: 'approved', ...l })] }), 80)).join('\n')
      const waiting = of({ approvedIn: SESSION, memoryId: 1901, waiting: true })
      expect(waiting).toContain('#1901')
      expect(waiting).toContain('[Retry]')
      expect(waiting).toContain('[Cancel]')
      const requested = of({ approvedIn: SESSION, memoryId: 1901, requestedHere: true })
      expect(requested).toContain('rule edit requested #1901')
      expect(requested).not.toContain('[')
      const failed = of({ approvedIn: 'sess-2', memoryError: 'no id' })
      expect(failed).toContain('no id')
      expect(failed).toContain('[Retry]')
      expect(failed).not.toContain('[Cancel]')
      const other = of({ approvedIn: 'sess-2', memoryId: 1901 })
      expect(other).toContain('approved in another session')
      expect(other).toContain('[Retry here]')
      expect(other).toContain('[Cancel]')
      const left = of({ approvedIn: SESSION, memoryId: 1901 })
      expect(left).toContain('[Retry here]')
      expect(left).toContain('[Cancel]')
    }),
  )

  test(
    'applied with a revert requested: Revert again when not requested here, read only when it is',
    en(() => {
      const of = (l: Partial<Lesson>) => texts(lessonsLines(view({ lessons: [lesson({ state: 'applied', revertRequested: true, ...l })] }), 80)).join('\n')
      expect(of({})).toContain('revert requested')
      expect(of({})).toContain('[Revert]')
      expect(of({ requestedHere: true })).toContain('revert requested')
      expect(of({ requestedHere: true })).not.toContain('[Revert]')
    }),
  )

  test(
    'applied shows before → after and the verdict; Revert only when not helping',
    en(() => {
      const of = (verdict: 'helping' | 'not-helping') =>
        texts(
          lessonsLines(
            view({
              lessons: [lesson({ state: 'applied', measure: { verdict, beforeRate: 0.4, afterRate: verdict === 'helping' ? 0.1 : 0.5, beforeN: 20, afterN: 9 } })],
            }),
            80,
          ),
        ).join('\n')
      expect(of('helping')).toContain('40% → 10%')
      expect(of('helping')).not.toContain('[Revert]')
      expect(of('not-helping')).toContain('[Revert]')
    }),
  )

  test(
    'watching is one line each; rejected and reverted are a count',
    en(() => {
      const lines = texts(
        lessonsLines(
          view({
            lessons: [
              lesson({ key: 'loop:worker:opus', state: 'watching', strikes: 1 }),
              lesson({ key: 'stuck:worker:opus', state: 'rejected' }),
              lesson({ key: 'heavy:Explore:haiku', state: 'reverted' }),
            ],
          }),
          80,
        ),
      )
      expect(lines.filter(l => l.includes('loop:worker:opus')).length).toBe(1)
      expect(lines.join('\n')).not.toContain('stuck:worker:opus')
      expect(lines.join('\n')).toContain('+2 rejected / reverted')
    }),
  )

  test(
    'narrow widths drop the p90 and mean-token columns',
    en(() => {
      const v = view({ health: [health()] })
      const wide = texts(lessonsLines(v, 80)).join('\n')
      const narrow = texts(lessonsLines(v, 50)).join('\n')
      expect(wide).toContain('p90')
      expect(wide).toContain('40.0s')
      expect(narrow).not.toContain('p90')
      expect(narrow).not.toContain('40.0s')
      expect(narrow).toContain('12.0s')
    }),
  )
})

describe('lessons tab', () => {
  test('the tab follows Tasks, labelled in both locales', () => {
    const at = () => TABS.findIndex(x => x.page === 'lessons')
    try {
      setLocale('en')
      expect(at()).toBe(TABS.findIndex(x => x.page === 'tasks') + 1)
      expect(TABS[at()]?.label).toBe('Lessons')
      setLocale('zh-TW')
      expect(TABS[at()]?.label).toBe('教訓')
    } finally {
      setLocale('zh-TW')
    }
  })
})

let seq = 0
// a finished Explore row of another session that trips `tiny`
const tinyRow = (at: number): DispatchRow => {
  seq++
  return {
    v: 1,
    id: `old-${seq}`,
    session: 'old',
    project: 'p',
    at,
    type: 'Explore',
    model: HAIKU,
    family: 'haiku',
    background: false,
    desc: `find ${seq}`,
    promptLen: 10,
    doneAt: at + 1_000,
    durationMs: 1_000,
    reason: 'answer',
    tokens: { in: 1, out: 2, cr: 3, cw: 4 },
    tools: 1,
    toolErrors: 0,
  }
}

// the engine beneath the mod, with a file system kept in `files`
const world = (on: On, files = new Map<string, string>()) => {
  const runs: string[][] = []
  // the reads and lists of the learning loop's files
  const io = { reads: 0, lists: 0 }
  const counted = (path: string, kind: 'reads' | 'lists') => {
    if (path.startsWith(`${HOME}/.claude/jarvis`)) io[kind]++
  }
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, { HOME, JARVIS_LANG: 'en' })
  on('session.start', async (_$, e) => ({ cwd: e.cwd }))
  on('session.id', async () => ({ value: SESSION }))
  on('classic.SessionStart', async () => ({}))
  on('agent.list', async () => ({ value: [] as never }))
  on('tool.call', async () => ({ result: {} as never }))
  on('tool.register', async (_$, e) => ({ value: { tool: `mcp__jarvis__${e.name}` } }))
  on('prompt.compose', async () => ({ sections: [] }))
  on('prompt.submit', async (_$, e) => ({ text: e.text, ...(e.context === undefined ? {} : { context: e.context }) }))
  on('turn.complete', async (_$, e) => ({ text: e.answer }))
  on('fs.read', async (_$, e) => {
    counted(e.path, 'reads')
    const t = files.get(e.path)
    if (t === undefined) throw new Error('ENOENT')
    return { value: t }
  })
  on('fs.write', async (_$, e) => {
    files.set(e.path, e.text)
    return { value: undefined as void }
  })
  on('fs.stat', async (_$, e) => {
    const t = files.get(e.path)
    if (t === undefined) throw new Error('ENOENT')
    return { value: { kind: 'file' as const, size: t.length, mtimeMs: NOW, isLink: false } }
  })
  on('fs.list', async (_$, e) => {
    counted(e.path, 'lists')
    const out = new Map<string, 'file' | 'dir'>()
    for (const k of files.keys()) {
      if (!k.startsWith(`${e.path}/`)) continue
      const rest = k.slice(e.path.length + 1)
      const i = rest.indexOf('/')
      out.set(i < 0 ? rest : rest.slice(0, i), i < 0 ? 'file' : 'dir')
    }
    if (out.size === 0) throw new Error('ENOENT')
    return { value: [...out].map(([name, kind]) => ({ name, kind, size: 0, mtimeMs: NOW, isLink: false })) }
  })
  on('process.run', async (_$, e) => {
    runs.push([...e.argv])
    return { value: { exitCode: 0, stdout: '{"id":1901}', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return { files, clock, runs, io }
}

// two tiny strikes of another session, yesterday
const twoStrikes = (): Map<string, string> =>
  new Map([[ledgerFile(HOME, dayKey(NOW - DAY), 'old'), encodeRows([tinyRow(NOW - DAY), tinyRow(NOW - DAY + 60_000)])]])

const PANE = { title: 'Jarvis', isFocused: true, bodyColumns: 80, placement: 'dock' as const, scroll: { offset: 0, bodyRows: 45 }, view: {} }

const mount = ($: Engine, surface: 'terminal' | 'desktop' = 'terminal') =>
  $.ui.mount({ plugin: 'jarvis', surface, component: 'Pane', requestId: 'jarvis', props: PANE, viewport: { columns: 100, rows: 55 } })

// the test runtime's timer, which the mod's es2023 lib does not declare
const later = (globalThis as unknown as { setTimeout: (f: () => void, ms: number) => unknown }).setTimeout
const settle = () => new Promise<void>(r => later(() => r(), 5))

// a started session showing the Lessons tab
const onLessons = async ($: Engine, w: { clock: { advance: (ms: number) => Promise<unknown> } }) => {
  await $.session.start({ cwd: '/w/proj', surface: 'terminal', isInteractive: true })
  await w.clock.advance(BOOT_MS)
  const ui = await mount($)
  await ui.press({ key: 'tab-lessons' })
  await ui.unmount()
  await settle()
}

const buttonKeys = (tree: Node): string[] => all(tree, x => x.type === 'Button').map(b => String(b.props?.['key'] ?? ''))

describe('lessons tab wired', () => {
  test('the terminal draws the page with a candidate’s Approve and Reject Buttons', async ($, on) => {
    const w = world(on, twoStrikes())
    try {
      await onLessons($, w)
      const tree = await drawOn($, 'terminal')
      const words = textOf(tree)
      expect(words).toContain('Dispatch health')
      expect(words).toContain(KEY)
      expect(buttonKeys(tree)).toContain(`lesson-approve-${KEY}`)
      expect(buttonKeys(tree)).toContain(`lesson-reject-${KEY}`)
    } finally {
      setLocale('zh-TW')
    }
  })

  test('pressing Approve approves the lesson and writes it down', async ($, on) => {
    const w = world(on, twoStrikes())
    try {
      await onLessons($, w)
      const ui = await mount($)
      await ui.press({ key: `lesson-approve-${KEY}` })
      await ui.unmount()
      await settle()
      const events = w.files.get(lessonsFile(HOME, SESSION)) ?? ''
      expect(events).toContain('"kind":"approve"')
      expect(events).toContain('"kind":"memory"')
    } finally {
      setLocale('zh-TW')
    }
  })

  test('a main turn that ends without applied shows Retry and Cancel at once', async ($, on) => {
    const w = world(on, twoStrikes())
    try {
      await onLessons($, w)
      const ui = await mount($)
      await ui.press({ key: `lesson-approve-${KEY}` })
      await ui.unmount()
      await settle()
      // drawn once while the request waits for the next prompt, so the page is cached
      expect(buttonKeys(await drawOn($, 'terminal'))).not.toContain(`lesson-retry-${KEY}`)
      await $.prompt.submit({ text: 'go on', wait: false, origin: { kind: 'composer' } } as never)
      await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never)
      const keys = buttonKeys(await drawOn($, 'terminal'))
      expect(keys).toContain(`lesson-retry-${KEY}`)
      expect(keys).toContain(`lesson-cancel-${KEY}`)
    } finally {
      setLocale('zh-TW')
    }
  })

  test('two quick Approve presses store one memory and record one approve', async ($, on) => {
    const w = world(on, twoStrikes())
    try {
      await onLessons($, w)
      // the same Button pressed twice before the page is drawn again
      const ui = await mount($)
      await Promise.all([ui.press({ key: `lesson-approve-${KEY}` }), ui.press({ key: `lesson-approve-${KEY}` })])
      await ui.unmount()
      await settle()
      const kinds = decodeEvents(w.files.get(lessonsFile(HOME, SESSION)) ?? '').map(e => e.kind)
      expect(kinds).toEqual(['approve', 'memory'])
      expect(w.runs.filter(a => a[0]?.endsWith('memory-mcp')).length).toBe(1)
    } finally {
      setLocale('zh-TW')
    }
  })

  test('an approval left by an ended session shows Retry here and Cancel; Retry here asks for the rule edit in this session', async ($, on) => {
    const files = twoStrikes()
    files.set(
      lessonsFile(HOME, 'sess-A'),
      encodeEvents([
        { key: KEY, kind: 'approve', at: NOW - 60_000, session: 'sess-A' },
        { key: KEY, kind: 'memory', at: NOW - 60_000, session: 'sess-A', memoryId: 1901 },
      ]),
    )
    const w = world(on, files)
    try {
      await onLessons($, w)
      const keys = buttonKeys(await drawOn($, 'terminal'))
      expect(keys).toContain(`lesson-retryHere-${KEY}`)
      expect(keys).toContain(`lesson-cancel-${KEY}`)
      const ui = await mount($)
      await ui.press({ key: `lesson-retryHere-${KEY}` })
      await ui.unmount()
      await settle()
      const out = await $.prompt.submit({ text: 'go on', wait: false, origin: { kind: 'composer' } } as never)
      expect((out.context ?? []).join('\n')).toContain('mcp__jarvis__lesson')
      expect((out.context ?? []).join('\n')).toContain('#1901')
      const tree = await drawOn($, 'terminal')
      expect(textOf(tree)).toContain('#1901')
      expect(buttonKeys(tree)).not.toContain(`lesson-retryHere-${KEY}`)
    } finally {
      setLocale('zh-TW')
    }
  })

  test('drawing the page reads no file; the slow tick reloads the ledger and the page shows what it found', async ($, on) => {
    const w = world(on, twoStrikes())
    try {
      await onLessons($, w)
      await drawOn($, 'terminal')
      // another session's two tiny workers, written after this session loaded
      w.files.set(ledgerFile(HOME, dayKey(NOW), 'other'), encodeRows([{ ...tinyRow(NOW - 60_000), type: 'worker' }, { ...tinyRow(NOW - 30_000), type: 'worker' }]))
      w.io.lists = 0
      w.io.reads = 0
      await w.clock.advance(LOAD_MS + IDLE_MS)
      await settle()
      expect(w.io.lists).toBeGreaterThan(0)
      w.io.lists = 0
      w.io.reads = 0
      const tree = await drawOn($, 'terminal')
      expect(w.io).toEqual({ reads: 0, lists: 0 })
      expect(textOf(tree)).toContain('tiny:worker:haiku')
    } finally {
      setLocale('zh-TW')
    }
  })

  test('with no HOME the page draws the empty state', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    mock.env(on, { JARVIS_LANG: 'en' })
    on('session.start', async (_$, e) => ({ cwd: e.cwd }))
    on('session.id', async () => ({ value: SESSION }))
    on('classic.SessionStart', async () => ({}))
    on('agent.list', async () => ({ value: [] as never }))
    try {
      await onLessons($, { clock })
      const tree = await drawOn($, 'terminal')
      expect(textOf(tree)).toContain('No dispatches recorded yet')
    } finally {
      setLocale('zh-TW')
    }
  })
})

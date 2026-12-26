import type { EngineInterface, Timer } from 'claude-code'

import type { ChangesIo } from './changes'
import type { FleetIo } from './fleetSource'

// What the hooks lean on: bookkeeping that never reaches Claude's work, the machine behind
// `$`, and timers.

// what a git run or a cache write of the changes page is given
const RUN_TIMEOUT_MS = 5_000

// Runs bookkeeping: what fails in it, at once or later, is left undone and answers undefined.
export async function quiet<T>(f: () => T | Promise<T>): Promise<T | undefined> {
  try {
    return await f()
  } catch {
    return undefined
  }
}

type Ran = { exitCode: number; stdout: string; stderr: string; truncated?: boolean }
type HostIo = Omit<ChangesIo, 'run'> & Pick<FleetIo, 'list'> & { run: (argv: readonly string[]) => Promise<Ran | undefined> }

// The machine as the pages ask it, from a hook's own `$`; a failure reads as nothing.
export function ioOf($: Pick<EngineInterface, 'fs' | 'process'>, timeoutMs = RUN_TIMEOUT_MS): HostIo {
  return {
    stat: path =>
      quiet(async () => {
        const s = await $.fs.stat(path)
        return { kind: s.kind, size: s.size, mtimeMs: s.mtimeMs }
      }),
    read: path =>
      quiet(async () => {
        const text = await $.fs.read(path)
        return typeof text === 'string' ? text : undefined
      }),
    write: async (path, text) => (await quiet(async () => (await $.fs.write(path, text), true))) === true,
    run: argv =>
      quiet(async () => {
        const r = await $.process.run(argv, { timeoutMs })
        return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, ...(r.isStdoutTruncated && { truncated: true }) }
      }),
    list: dir => quiet(() => $.fs.list(dir)),
  }
}

// An imported helper that takes `$` is a function declaration: the engine follows `$` into no other.
export function redraw($: Pick<EngineInterface, 'ui'>): void {
  void quiet(() => $.ui.invalidate('ui.render'))
}

// A timer that can be started again at another period; without a live clock it stays off.
export type Repeating = { timer?: Timer; period: number }

export function stopTimer(r: Repeating): void {
  r.timer?.cancel()
  r.timer = undefined
}

export function startTimer($: Pick<EngineInterface, 'clock'>, r: Repeating, ms: number, f: () => unknown): void {
  if (r.timer !== undefined && ms === r.period) return
  stopTimer(r)
  r.period = ms
  try {
    r.timer = $.clock.every(ms, f as () => void)
  } catch {
    // no live clock
  }
}

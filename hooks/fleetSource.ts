import type { FleetCursor, FleetFile, FleetJumpError, FleetSession, FleetTail, FleetView } from '../types'
import { EMPTY_TAIL, addToday, dayStart, emptyHours, freshFile, onDay, parsePanes, parseQuota, resumeFrom, splitLines, tailOf, transcriptPath } from './fleet'
import { dayKey } from './values'

// How often the fleet page asks herdr and the transcripts, while it is in view.
export const FLEET_MS = 5000
export const FLEET_RUN_TIMEOUT_MS = 5000
// The tail read for a session's last words, heartbeat and tools.
export const TAIL_BYTES = 262_144
// The most transcript reads one refresh makes; the rest wait for the next.
export const MAX_READS = 8
export const LIMITS_PATH = '.claude/herdr-usagebar/claude-limits-latest.json'
export const PANE_LIST: readonly string[] = ['herdr', 'pane', 'list']
export const WORKSPACE_LIST: readonly string[] = ['herdr', 'workspace', 'list']

export type RunOut = { exitCode: number; stdout: string; stderr: string; truncated: boolean }

// A directory entry, as `$.fs.list` gives it.
export type FleetEntry = { name: string; kind: string; size: number; mtimeMs: number }

// The host, as the fleet reads it: a command run (undefined when it could not), a file's
// size and time (undefined when missing), a small file's text, a directory's entries
// (undefined when missing).
export type FleetIo = {
  home: string
  run: (argv: readonly string[]) => Promise<RunOut | undefined>
  stat: (path: string) => Promise<{ size: number; mtimeMs: number } | undefined>
  read: (path: string) => Promise<string | undefined>
  list: (dir: string) => Promise<FleetEntry[] | undefined>
}

export const EMPTY_FLEET: FleetView = { at: 0, sessions: [], linkLost: false, scanning: true, hourly: emptyHours() }

export function focusArgv(paneId: string): string[] {
  return ['herdr', 'agent', 'focus', paneId]
}

export function withJump(view: FleetView, err: FleetJumpError | undefined): FleetView {
  const next: FleetView = { ...view }
  if (err) next.jumpError = err
  else delete next.jumpError
  return next
}

// One look at the fleet: herdr's Claude panes, each transcript and subagent transcript
// read only when it changed (the main one's tail for the last words, the bytes added
// since for today's use; one last written before today has no use of today to read),
// at most MAX_READS reads; herdr not answering keeps the last fleet, flagged lost.
export async function refreshFleet(
  io: FleetIo,
  prev: FleetView,
  cursor: FleetCursor,
  now: number,
): Promise<{ view: FleetView; cursor: FleetCursor }> {
  const paneOut = await io.run(PANE_LIST)
  const spaceOut = paneOut?.exitCode === 0 ? await io.run(WORKSPACE_LIST) : undefined
  const panes = paneOut?.exitCode === 0 ? parsePanes(paneOut.stdout, spaceOut?.exitCode === 0 ? spaceOut.stdout : '{}') : undefined
  if (!panes) return { view: { ...prev, at: now, linkLost: true }, cursor }

  const today = dayKey(now)
  const midnight = dayStart(now)
  const next: FleetCursor = {}
  let reads = 0
  let behind = false

  // the bytes of `path` after `file`'s offset counted into today; done when they reach `size`
  const countRest = async (path: string, file: FleetFile, size: number): Promise<{ file: FleetFile; done: boolean }> => {
    if (file.offset >= size) return { file, done: true }
    if (reads >= MAX_READS) return { file, done: false }
    const chunk = await io.run(['tail', '-c', `+${file.offset + 1}`, path])
    reads += 1
    if (chunk?.exitCode !== 0) return { file, done: false }
    const { rows, bytes } = splitLines(chunk.stdout, false)
    const counted = addToday(file, rows, bytes, now)
    return { file: counted, done: !chunk.truncated && counted.offset >= size }
  }

  // a file read to its end is caught up for today; one not yet caught up today keeps the
  // scan going, while one that was only lags
  const settle = (file: FleetFile, done: boolean): FleetFile => {
    if (done) return { ...file, caughtUpDay: today }
    if (file.caughtUpDay !== today) behind = true
    return file
  }

  // every file of the fleet first, then the reads handed out the longest unread first
  type Job = { path: string; size: number; mtimeMs: number; main: boolean }
  const jobs: Job[] = []
  // `paths`: the session's transcript, then its subagents'
  const plans: { base: FleetSession; paths: string[] }[] = []
  for (const p of panes) {
    const base: FleetSession = { ...p, stamps: [], tools: 0, todayTokens: 0, todayCost: 0, hourly: emptyHours() }
    if (p.sessionId === '' || p.cwd === '') {
      plans.push({ base, paths: [] })
      continue
    }
    const path = transcriptPath(io.home, p.cwd, p.sessionId)
    const st = await io.stat(path)
    if (st) jobs.push({ path, size: st.size, mtimeMs: st.mtimeMs, main: true })
    else if (cursor[path]) next[path] = cursor[path]
    // the subagents' transcripts, in the folder of the session's name
    const dir = path.replace(/\.jsonl$/, '/subagents')
    const paths = [path]
    const entries = await io.list(dir)
    if (entries) {
      for (const e of entries) {
        if (e.kind !== 'file' || !e.name.endsWith('.jsonl')) continue
        const subPath = `${dir}/${e.name}`
        paths.push(subPath)
        jobs.push({ path: subPath, size: e.size, mtimeMs: e.mtimeMs, main: false })
      }
    } else {
      // a folder that could not be listed keeps its files as they were
      for (const [key, f] of Object.entries(cursor)) {
        if (!key.startsWith(`${dir}/`)) continue
        next[key] = f
        paths.push(key)
      }
    }
    plans.push({ base, paths })
  }

  const readAt = (j: Job) => cursor[j.path]?.readAt ?? 0
  for (const j of [...jobs].sort((x, y) => readAt(x) - readAt(y))) {
    const old = cursor[j.path]
    if (old?.offset === j.size && old.mtimeMs === j.mtimeMs) {
      next[j.path] = settle(onDay(old, today), true)
      continue
    }
    if (j.main && reads >= MAX_READS) {
      if (old) next[j.path] = old
      if (old?.caughtUpDay !== today) behind = true
      continue
    }
    const before = reads
    let tail: FleetTail | undefined
    let snapped = true
    if (j.main) {
      const snap = await io.run(['tail', '-c', String(TAIL_BYTES), j.path])
      reads += 1
      tail = snap?.exitCode === 0 ? tailOf(splitLines(snap.stdout, j.size > TAIL_BYTES).rows, now) : (old?.tail ?? EMPTY_TAIL)
      snapped = snap?.exitCode === 0 && !snap.truncated
    }
    // last written before today and not yet seen today: read to its end, nothing counted
    const quiet = j.mtimeMs < midnight && old?.day !== today
    const { file, done } = quiet
      ? { file: { ...onDay(old ?? freshFile(now), today), offset: j.size }, done: true }
      : await countRest(j.path, resumeFrom(old, j.size, now) ?? freshFile(now), j.size)
    const read = { ...file, size: j.size, mtimeMs: j.mtimeMs, ...(tail ? { tail } : {}), ...(reads > before ? { readAt: now } : {}) }
    next[j.path] = settle(read, snapped && done)
  }

  // each session's use today, and the fleet's by the hour: a file two sessions share counts
  // for both, but once in the fleet's
  const hourly = emptyHours()
  const counted = new Set<string>()
  const sessions = plans.map(({ base, paths }): FleetSession => {
    const used = { todayTokens: 0, todayCost: 0, hourly: emptyHours() }
    for (const p of paths) {
      const f = next[p]
      if (f?.day !== today) continue
      used.todayTokens += f.tokens
      used.todayCost += f.cost
      f.hourly?.forEach((v, h) => {
        used.hourly[h] = (used.hourly[h] ?? 0) + v
        if (!counted.has(p)) hourly[h] = (hourly[h] ?? 0) + v
      })
      counted.add(p)
    }
    return { ...base, ...next[paths[0] ?? '']?.tail, ...used }
  })

  const quota = parseQuota(await io.read(`${io.home}/${LIMITS_PATH}`))
  return {
    view: {
      at: now,
      sessions,
      linkLost: false,
      scanning: behind,
      hourly,
      ...(quota ? { quota } : {}),
      ...(prev.jumpError ? { jumpError: prev.jumpError } : {}),
    },
    cursor: next,
  }
}

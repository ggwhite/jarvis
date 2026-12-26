import type { JarvisChange } from '../types'
import { CREATED, UNKNOWN } from './changes'
import type { ChangesIo } from './changes'
import { t } from './i18n'

export const GIT = '/usr/bin/git'
export const MAX_UNTRACKED = 50

export type NumstatRow = { path: string; add: number; del: number; binary: boolean }

type NumberedRow = { kind: 'add' | 'del' | 'ctx'; old?: number; new?: number; text: string }
export type DiffRow =
  | { kind: 'hunk' | 'note'; text: string }
  | NumberedRow

export const numbered = (r: DiffRow): r is NumberedRow => r.kind !== 'hunk' && r.kind !== 'note'

export type FileStat = { add: number; del: number; binary: boolean; deleted: boolean; vsHead: boolean }

export type Failed = { error: string }

export type UnpushedFile = { path: string; add: number; del: number; binary: boolean; untracked: boolean }

// `note` says why it compares with HEAD when it was meant to compare with origin
export type Unpushed = { target?: string; base: string; ahead: number; files: UnpushedFile[]; note?: string }

export const isFailed = (x: unknown): x is Failed =>
  typeof x === 'object' && x !== null && typeof (x as { error?: unknown }).error === 'string'

const numstatRow = (m: RegExpExecArray | null): NumstatRow[] => {
  if (!m) return []
  const binary = m[1] === '-'
  return [{ path: m[3] ?? '', add: binary ? 0 : Number(m[1]), del: binary ? 0 : Number(m[2]), binary }]
}

export const parseNumstat = (stdout: string): NumstatRow[] =>
  stdout.split('\n').flatMap(line => numstatRow(/^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line)))

// `diff --numstat -z --no-renames`: `add\tdel\tpath` records ended by NUL, paths unquoted
export const parseNumstatZ = (stdout: string): NumstatRow[] =>
  stdout.split('\0').flatMap(rec => numstatRow(/^(\d+|-)\t(\d+|-)\t(.+)$/s.exec(rec)))

export function parseDiff(stdout: string): DiffRow[] {
  const rows: DiffRow[] = []
  let oldN = 0
  let newN = 0
  let inHunk = false
  for (const line of stdout.split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (h) {
      oldN = Number(h[1])
      newN = Number(h[2])
      inHunk = true
      rows.push({ kind: 'hunk', text: line })
    } else if (line.startsWith('diff --git ')) {
      inHunk = false
    } else if (inHunk && line.startsWith('+')) {
      rows.push({ kind: 'add', new: newN, text: line.slice(1) })
      newN += 1
    } else if (inHunk && line.startsWith('-')) {
      rows.push({ kind: 'del', old: oldN, text: line.slice(1) })
      oldN += 1
    } else if (inHunk && line.startsWith(' ')) {
      rows.push({ kind: 'ctx', old: oldN, new: newN, text: line.slice(1) })
      oldN += 1
      newN += 1
    } else if (inHunk && line.startsWith('\\')) {
      rows.push({ kind: 'note', text: line })
    }
  }
  return rows
}

// `git diff --no-index` exits 1 when the two differ, but also on errors (missing file,
// a directory); only an `error:`/`fatal:` line in stderr means it failed, `warning:` lines
// (e.g. CRLF under core.autocrlf) come with a real difference
export const answered = (r: { exitCode: number; stderr: string } | undefined, differs = false): r is { exitCode: number; stdout: string; stderr: string } =>
  r !== undefined && (r.exitCode === 0 || (differs && r.exitCode === 1 && !/^(error|fatal):/m.test(r.stderr)))

// what runs a command, all most of git's questions need
export type Run = Pick<ChangesIo, 'run'>

export const git = (io: Run, repo: string, ...args: string[]) => io.run([GIT, '-C', repo, ...args])

// A question git answers in one line: the line trimmed, or undefined when it failed.
export async function gitLine(io: Run, repo: string, ...args: string[]): Promise<string | undefined> {
  const r = await git(io, repo, ...args)
  return r?.exitCode === 0 ? r.stdout.trim() : undefined
}

export const failed = (what: string): Failed => ({ error: t('err.failed', { what }) })

// the diff `argv` prints
export async function diffOf(io: Run, argv: string[], differs = false): Promise<DiffRow[] | Failed> {
  const r = await io.run(argv)
  return answered(r, differs) ? parseDiff(r.stdout) : failed('git diff')
}

type Source = Pick<JarvisChange, 'path' | 'repo' | 'orig'>

// what a session change is compared by: its original against the file now, or HEAD when
// the original is unknown; undefined when there is nothing to compare with
async function sessionArgv(io: ChangesIo, c: Source, kind: '--numstat' | '--no-color'): Promise<{ argv: string[]; deleted: boolean; vsHead: boolean } | undefined> {
  const deleted = (await io.stat(c.path)) === undefined
  if (c.orig === UNKNOWN) {
    if (c.repo === null) return undefined
    return { argv: [GIT, '-C', c.repo, 'diff', kind, '--no-renames', 'HEAD', '--', c.path], deleted, vsHead: true }
  }
  return { argv: [GIT, 'diff', '--no-index', kind, '--', c.orig, deleted ? CREATED : c.path], deleted, vsHead: false }
}

export async function sessionStat(io: ChangesIo, c: Source): Promise<FileStat | Failed> {
  const how = await sessionArgv(io, c, '--numstat')
  if (!how) return { error: t('err.noOriginal') }
  const r = await io.run(how.argv)
  if (!answered(r, true)) return failed('git diff')
  const row = parseNumstat(r.stdout)[0]
  return { add: row?.add ?? 0, del: row?.del ?? 0, binary: row?.binary ?? false, deleted: how.deleted, vsHead: how.vsHead }
}

export async function sessionDiff(io: ChangesIo, c: Source): Promise<DiffRow[] | Failed> {
  const how = await sessionArgv(io, c, '--no-color')
  return how ? diffOf(io, how.argv, true) : { error: t('err.noOriginal') }
}

export async function pickTarget(io: Run, repo: string): Promise<string | undefined> {
  const named = await gitLine(io, repo, 'symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD')
  if (named) return named
  for (const ref of ['origin/main', 'origin/master']) {
    if ((await gitLine(io, repo, 'rev-parse', '-q', '--verify', ref)) !== undefined) return ref
  }
  return undefined
}

export async function unpushedOf(io: ChangesIo, repo: string): Promise<Unpushed | Failed> {
  const target = await pickTarget(io, repo)
  let base = 'HEAD'
  let note = t('err.noOrigin')
  if (target !== undefined) {
    base = (await gitLine(io, repo, 'merge-base', 'HEAD', target)) || 'HEAD'
    note = base === 'HEAD' ? t('err.mergeBase') : ''
  }
  const ahead = base === 'HEAD' ? 0 : Number(await gitLine(io, repo, 'rev-list', '--count', `${base}..HEAD`)) || 0
  const d = await git(io, repo, 'diff', '--numstat', '-z', '--no-renames', base)
  if (!answered(d)) return failed('git diff')
  const files: UnpushedFile[] = parseNumstatZ(d.stdout).map(f => ({ ...f, path: `${repo}/${f.path}`, untracked: false }))
  const u = await git(io, repo, 'ls-files', '--others', '--exclude-standard', '-z')
  const untracked = answered(u) ? u.stdout.split('\0').filter(s => s !== '').slice(0, MAX_UNTRACKED) : []
  for (const rel of untracked) {
    const path = `${repo}/${rel}`
    const n = await io.run([GIT, 'diff', '--no-index', '--numstat', '--', CREATED, path])
    const row = answered(n, true) ? parseNumstat(n.stdout)[0] : undefined
    files.push({ path, add: row?.add ?? 0, del: 0, binary: row?.binary ?? false, untracked: true })
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { ...(target !== undefined ? { target } : {}), base, ahead, files, ...(note !== '' ? { note } : {}) }
}

export async function unpushedDiff(io: ChangesIo, repo: string, base: string, f: UnpushedFile): Promise<DiffRow[] | Failed> {
  const argv = f.untracked
    ? [GIT, 'diff', '--no-index', '--no-color', '--', CREATED, f.path]
    : [GIT, '-C', repo, 'diff', '--no-color', '--no-renames', base, '--', f.path]
  return diffOf(io, argv, true)
}

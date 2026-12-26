import type { ChangesIo } from './changes'
import { GIT, answered, diffOf, failed, git, gitLine, parseNumstatZ, pickTarget } from './gitDiff'
import type { DiffRow, Failed, NumstatRow, Run } from './gitDiff'
import { branchRows, countStatus, linesOf, parseBranchRefs, parseRemotes, parseStashes, parseWorktrees, worktreeRows } from './repoViews'
import type { BranchList, Remotes, StashInfo, WorktreeInfo, WorktreeRow } from './repoViews'
import { t } from './i18n'

export const ENV = '/usr/bin/env'
// how long a fetch may take before it is given up
export const FETCH_TIMEOUT_MS = 60_000

export const BRANCH_FORMAT =
  '--format=%(refname)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(committerdate:unix)%00%(objectname:short)%00%(HEAD)%00%(subject)%1e'
export const STASH_FORMAT = '--format=%H%x00%gd%x00%ct%x00%gs%x1e'

// a stash's file; `untracked`: in the stash's third parent, not a change to a tracked file
export type StashFile = NumstatRow & { untracked: boolean }

// The remotes by their fetch URL, and when the repo was last fetched: FETCH_HEAD's mtime
// in the common git dir (a linked worktree's is its main repo's, given absolute).
export async function remotesOf(io: Pick<ChangesIo, 'run' | 'stat'>, repo: string): Promise<Remotes | Failed> {
  const r = await git(io, repo, 'remote', '-v')
  if (!answered(r)) return failed('git remote')
  const remotes = parseRemotes(r.stdout)
  const dir = await gitLine(io, repo, 'rev-parse', '--git-common-dir')
  if (!dir) return { remotes }
  const s = await io.stat(`${dir.startsWith('/') ? dir : `${repo}/${dir}`}/FETCH_HEAD`)
  return { remotes, ...(s !== undefined ? { fetchedAt: s.mtimeMs } : {}) }
}

// The branches as rows; those merged into the main branch (origin/HEAD, origin/main or
// origin/master) marked when there is one.
export async function branchesOf(io: Run, repo: string): Promise<BranchList | Failed> {
  const r = await git(io, repo, 'for-each-ref', '--sort=-committerdate', BRANCH_FORMAT, 'refs/heads', 'refs/remotes')
  if (!answered(r)) return failed('git for-each-ref')
  const target = await pickTarget(io, repo)
  let merged: Set<string> | undefined
  if (target !== undefined) {
    const m = await git(io, repo, 'for-each-ref', `--merged=${target}`, '--format=%(refname)', 'refs/heads', 'refs/remotes')
    if (answered(m)) merged = new Set(linesOf(m.stdout))
  }
  return branchRows(parseBranchRefs(r.stdout), merged)
}

export async function stashesOf(io: Run, repo: string): Promise<StashInfo[] | Failed> {
  const r = await git(io, repo, 'stash', 'list', STASH_FORMAT)
  return answered(r) ? parseStashes(r.stdout) : failed('git stash')
}

// A stash's files, untracked ones included; those its third parent holds are untracked (no
// third parent: none are).
export async function stashFiles(io: Run, repo: string, sha: string): Promise<StashFile[] | Failed> {
  const r = await git(io, repo, 'stash', 'show', '--include-untracked', '--numstat', '-z', '--no-renames', sha)
  if (!answered(r)) return failed('git stash')
  const u = await git(io, repo, 'ls-tree', '-r', '--name-only', '-z', `${sha}^3`)
  const untracked = new Set(answered(u) ? u.stdout.split('\x00').filter(s => s !== '') : [])
  return parseNumstatZ(r.stdout.replace(/^\n+/, '')).map(f => ({ ...f, untracked: untracked.has(f.path) }))
}

// A tracked file's change against the stash's base; an untracked file whole, from its third parent.
export async function stashFileDiff(io: Run, repo: string, sha: string, f: StashFile): Promise<DiffRow[] | Failed> {
  const argv = f.untracked
    ? [GIT, '-C', repo, 'show', '--no-color', '--no-renames', '--format=', `${sha}^3`, '--', f.path]
    : [GIT, '-C', repo, 'diff', '--no-color', '--no-renames', `${sha}^1`, sha, '--', f.path]
  return diffOf(io, argv)
}

// every worktree of the repo; undefined when git cannot list them
const worktreeList = async (io: Run, repo: string): Promise<WorktreeInfo[] | undefined> => {
  const r = await git(io, repo, 'worktree', 'list', '--porcelain', '-z')
  return answered(r) ? parseWorktrees(r.stdout) : undefined
}

// Every worktree with its uncommitted files; a pruned or bare one is not asked.
export async function worktreesOf(io: Run, repo: string): Promise<WorktreeRow[] | Failed> {
  const list = await worktreeList(io, repo)
  if (!list) return failed('git worktree')
  const dirty = new Map<string, number>()
  for (const w of list) {
    if (w.prunable || w.bare) continue
    const s = await git(io, w.path, 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=normal')
    if (answered(s)) dirty.set(w.path, countStatus(s.stdout))
  }
  return worktreeRows(list, dirty)
}

// `repo` and every worktree of its repository (they share its remote refs and FETCH_HEAD);
// `repo` alone when git cannot list them
export async function sameRepoPaths(io: Run, repo: string): Promise<string[]> {
  const list = (await worktreeList(io, repo)) ?? []
  return [...new Set([repo, ...list.map(w => w.path)])]
}

// Fetches every remote and prunes the gone branches, never asking for a password or passphrase.
export function fetchArgv(repo: string): string[] {
  return [ENV, 'GIT_TERMINAL_PROMPT=0', GIT, '-C', repo, '-c', 'core.sshCommand=ssh -o BatchMode=yes -o ConnectTimeout=10', 'fetch', '--all', '--prune']
}

// true when done; else why not: stderr's last line, or that it ran past its time
export async function fetchRepo(io: Run, repo: string): Promise<true | Failed> {
  const r = await io.run(fetchArgv(repo))
  if (r === undefined) return { error: t('err.fetchTimeout') }
  if (r.exitCode === 0) return true
  const last = linesOf(r.stderr).at(-1)
  return last === undefined ? failed('fetch') : { error: last }
}

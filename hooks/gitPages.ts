import type { EngineInterface } from 'claude-code'

import type { JarvisChange, JarvisUi } from '../types'
import { bashPaths, repoOf, reposOf } from './changes'
import type { ChangeMode, ChangesIo } from './changes'
import { MAX_LISTED, sessionGroups, unpushedGroups } from './changesView'
import type { ChangesView } from './changesView'
import { repoRows } from './commitsView'
import type { CommitsCtx, RepoList } from './commitsView'
import { commitFileDiff, commitFiles, commitTreeOf, findRepos, repoSummary } from './gitCommits'
import type { CommitFile, CommitTree, RepoSummary } from './gitCommits'
import { isFailed, sessionDiff, sessionStat, unpushedDiff, unpushedOf } from './gitDiff'
import type { DiffRow, Failed, FileStat, Unpushed, UnpushedFile } from './gitDiff'
import { FETCH_TIMEOUT_MS, branchesOf, fetchRepo, remotesOf, sameRepoPaths, stashFileDiff, stashFiles, stashesOf, worktreesOf } from './gitRepo'
import type { StashFile } from './gitRepo'
import { ioOf, quiet, redraw } from './host'
import { t as tr } from './i18n'
import type { BranchList, Remotes, RepoView, StashInfo, WorktreeRow } from './repoViews'

// What the changes page keeps between drawings. Git is asked in the background and the page
// redrawn when it answers: a drawing shows what git last said. What is dropped while git is
// still working it out is not kept when it comes.

type Host = Pick<EngineInterface, 'fs' | 'process' | 'ui'>
type Names = { cwd: string; home: string }

// the changes page reads its files' mtimes at most this often while drawn
const SCAN_MS = 2_000
// the commits mode's repo list redraws after this many repos answer, and once all have
const REDRAW_EVERY = 8

const orFailed = async <T,>(what: string, f: () => Promise<T | Failed>): Promise<T | Failed> => {
  try {
    return await f()
  } catch {
    return { error: tr('err.failed', { what }) }
  }
}

const gitDirOf = (repo: string): string => `${repo === '/' ? '' : repo}/.git`
const onDisk = async (io: ChangesIo, repo: string): Promise<boolean> => (await io.stat(gitDirOf(repo))) !== undefined

// A background run over a list of keys, git asked of each in turn, one run at a time; `at` is
// the key being asked, cleared when that key is dropped meanwhile.
type Sweep<T> = { got: Map<string, T>; run?: object; at?: string }

const resetSweep = (s: Sweep<unknown>) => {
  s.got.clear()
  s.run = undefined
}

async function sweep<T>($: Host, s: Sweep<T>, keys: readonly string[], ask: (key: string) => Promise<T>, every = Infinity): Promise<void> {
  if (s.run !== undefined || keys.length === 0) return
  const run = {}
  s.run = run
  for (const [i, key] of keys.entries()) {
    s.at = key
    const out = await ask(key)
    if (s.run !== run) return
    if (s.at === key) s.got.set(key, out)
    if ((i + 1) % every === 0) redraw($)
  }
  s.run = undefined
  redraw($)
}

// what a row's key opens on the diff page
type Opened = { mode: 'session'; change: JarvisChange } | { mode: 'unpushed'; repo: string; base: string; file: UnpushedFile }

// what 重新整理 on each sub-page asks again: its own keys and the remotes (the commits page
// also its commits' files and diffs, the stash page its stashes' files and diffs)
const REFRESH_KINDS: Record<RepoView, readonly string[]> = {
  log: ['t', 'f', 'd', 'r'],
  branches: ['b', 'r'],
  stash: ['s', 'sf', 'sd', 'r'],
  worktrees: ['w', 'r'],
}

// Everything the page keeps between drawings.
export const createGitPages = () => ({
  // each changed file's counts, by the file's mtime, size and edit count
  stats: { got: new Map() } as Sweep<{ sig: string; stat: FileStat | Failed }>,
  // the files' signatures as last read, and the changed files and repo roots found missing then
  sigs: new Map<string, string>(),
  gone: new Set<string>(),
  scannedAt: -Infinity,
  // each touched repo's unpushed changes, asked on entering the mode and on 重新整理, and
  // whether it was still on disk then
  unpushed: { got: new Map() } as Sweep<Unpushed | Failed>,
  live: new Map<string, boolean>(),
  // the diff page: what each listed file's key stands for, each key's diff by the signature it
  // was taken at, and the diff git is working out
  opened: new Map<string, Opened>(),
  diffs: new Map<string, { sig: string; rows: DiffRow[] | Failed }>(),
  diffing: undefined as { key: string } | undefined,
  // the repos the session's Bash calls touched, listed beside the recorded ones
  bashRepos: new Set<string>(),
  // the commits mode: the repos under the session directory (or why none), and each one's summary
  repos: undefined as string[] | Failed | undefined,
  finding: undefined as object | undefined,
  summaries: { got: new Map() } as Sweep<RepoSummary | Failed>,
  // what git said of a repo's page, by `kind\0repo\0id`, and the keys it is being asked
  answers: new Map<string, unknown>(),
  asking: new Map<string, object>(),
  // the repos a fetch is running for (a drop does not stop it), and why each one's last failed
  fetching: new Set<string>(),
  fetchError: new Map<string, string>(),
  // replaced by a reset, and by a drop of the whole commits mode: work begun before one can tell
  session: {},
  commitsKept: {},
})
export type GitPages = ReturnType<typeof createGitPages>

const touchedRepos = (g: GitPages, list: readonly JarvisChange[]): string[] => [...new Set([...reposOf(list), ...g.bashRepos])]

export function dropUnpushed(g: GitPages): void {
  resetSweep(g.unpushed)
  g.live.clear()
  for (const key of g.diffs.keys()) if (key.startsWith('u:')) g.diffs.delete(key)
  if (g.diffing?.key.startsWith('u:')) g.diffing = undefined
}

export function dropCommits(g: GitPages): void {
  g.commitsKept = {}
  g.repos = undefined
  g.finding = undefined
  resetSweep(g.summaries)
  g.answers.clear()
  g.asking.clear()
  g.fetchError.clear()
}

// a new, cleared or resumed session starts empty; a fetch goes on
export function resetGitPages(g: GitPages): void {
  for (const running of [g.stats, g.unpushed, g.summaries]) resetSweep(running)
  Object.assign(g, { ...createGitPages(), fetching: g.fetching })
}

// forgets a repo's keys, of these kinds or all of them, those git is still working out included
function dropKeys(g: GitPages, repo: string, kinds?: readonly string[]): void {
  for (const key of [...g.answers.keys(), ...g.asking.keys()]) {
    const [kind = '', of] = key.split('\0')
    if (of !== repo || (kinds !== undefined && !kinds.includes(kind))) continue
    g.answers.delete(key)
    g.asking.delete(key)
  }
}

function dropSummary(g: GitPages, repo: string): void {
  g.summaries.got.delete(repo)
  if (g.summaries.at === repo) g.summaries.at = undefined
}

export function refreshRepo(g: GitPages, repo: string, view: RepoView): void {
  dropKeys(g, repo, REFRESH_KINDS[view])
  if (view === 'log') dropSummary(g, repo)
  g.fetchError.delete(repo)
}

// What git said of `key`, a failure included; undefined while it is being asked.
function askGit<T>($: Host, g: GitPages, key: string, what: string, f: () => Promise<T | Failed>): T | Failed | undefined {
  const hit = g.answers.get(key) as T | Failed | undefined
  if (hit !== undefined || g.asking.has(key)) return hit
  const run = {}
  g.asking.set(key, run)
  void (async () => {
    const out = await orFailed(what, f)
    if (g.asking.get(key) !== run) return
    g.asking.delete(key)
    g.answers.set(key, out)
    redraw($)
  })()
  return undefined
}

async function sessionView($: Host, g: GitPages, all: readonly JarvisChange[], now: number, names: Names): Promise<ChangesView> {
  const io = ioOf($)
  const list = all.slice(0, MAX_LISTED)
  if (now - g.scannedAt >= SCAN_MS) {
    g.scannedAt = now
    const roots = [...new Set(list.flatMap(c => (c.repo !== null ? [c.repo] : [])))]
    const [seen, rootsSeen] = await Promise.all([Promise.all(list.map(c => io.stat(c.path))), Promise.all(roots.map(r => onDisk(io, r)))])
    g.sigs = new Map(list.map((c, i) => [c.path, `${seen[i]?.mtimeMs ?? 'gone'}:${seen[i]?.size ?? 0}:${c.touches}`]))
    g.gone = new Set([...list.filter((_, i) => seen[i] === undefined).map(c => c.path), ...roots.filter((_, i) => !rootsSeen[i])])
  }
  const sigOf = (c: JarvisChange): string => g.sigs.get(c.path) ?? `new:${c.touches}`
  // a removed repo's files are only counted: git is not asked of them
  const asked = list.filter(c => c.repo === null || !g.gone.has(c.repo))
  const stale = new Map(asked.filter(c => g.stats.got.get(c.path)?.sig !== sigOf(c)).map(c => [c.path, c]))
  const known = new Map(asked.flatMap(c => {
    const hit = g.stats.got.get(c.path)
    return hit ? [[c.path, hit.stat] as const] : []
  }))
  void sweep($, g.stats, [...stale.keys()], async path => {
    const c = stale.get(path) as JarvisChange
    return { sig: sigOf(c), stat: await orFailed('git diff', () => sessionStat(io, c)) }
  })
  g.opened = new Map(list.map(c => [`s:${c.path}`, { mode: 'session', change: c }]))
  return { mode: 'session', groups: sessionGroups(list, known, names, g.gone), pending: stale.size > 0, total: all.length }
}

async function unpushedView($: Host, g: GitPages, all: readonly JarvisChange[], names: Names): Promise<ChangesView> {
  const io = ioOf($)
  const touched = touchedRepos(g, all)
  // a repo whose `.git` is gone with its root (a removed worktree) is not listed: git has
  // nothing to say of it
  for (const repo of touched) if (!g.live.has(repo)) g.live.set(repo, await onDisk(io, repo))
  const listed = touched.filter(r => g.live.get(r) === true)
  const missing = listed.filter(r => !g.unpushed.got.has(r))
  void sweep($, g.unpushed, missing, repo => orFailed('git diff', () => unpushedOf(io, repo)))
  g.opened = new Map()
  for (const repo of listed) {
    const r = g.unpushed.got.get(repo)
    if (r === undefined || isFailed(r)) continue
    for (const file of r.files) g.opened.set(`u:${file.path}`, { mode: 'unpushed', repo, base: r.base, file })
  }
  return { mode: 'unpushed', groups: unpushedGroups(listed, g.unpushed.got, all, names), pending: missing.length > 0, total: listed.length }
}

// What the changes page lists now; the commits mode lists repos, not files: git is not asked of
// the session's files.
export function listChanges(
  $: Host,
  g: GitPages,
  mode: ChangeMode,
  all: readonly JarvisChange[],
  now: number,
  names: Names,
): ChangesView | Promise<ChangesView> {
  if (mode === 'commits') return { mode, groups: [], pending: false, total: 0 }
  return mode === 'unpushed' ? unpushedView($, g, all, names) : sessionView($, g, all, now, names)
}

// The diff of the file the row `key` stands for, as git gave it at the file's signature now
// (an unpushed file's also by the commit it is compared with); while git works a new one
// out, the last one it gave. A failure is kept until the signature moves or 重新整理 drops it.
export async function fileDiff($: Host, g: GitPages, key: string): Promise<DiffRow[] | Failed | undefined> {
  const item = g.opened.get(key)
  if (!item) return undefined
  const io = ioOf($)
  const s = await io.stat(item.mode === 'session' ? item.change.path : item.file.path)
  const file = `${s?.mtimeMs ?? 'gone'}:${s?.size ?? 0}`
  const sig = item.mode === 'session' ? `${file}:${item.change.touches}` : `${item.base}:${file}`
  const hit = g.diffs.get(key)
  if (hit?.sig === sig) return hit.rows
  if (g.diffing?.key !== key) {
    const run = { key }
    g.diffing = run
    void (async () => {
      const rows = await orFailed('git diff', () =>
        item.mode === 'session' ? sessionDiff(io, item.change) : unpushedDiff(io, item.repo, item.base, item.file),
      )
      if (g.diffing !== run) return
      g.diffing = undefined
      g.diffs.set(key, { sig, rows })
      redraw($)
    })()
  }
  return hit && !isFailed(hit.rows) ? hit.rows : undefined
}

// The commits mode's repo list: the repos find gave with the touched ones still on disk,
// each as git last said.
export function repoList($: Host, g: GitPages, all: readonly JarvisChange[], names: Names): RepoList {
  const io = ioOf($)
  const touched = touchedRepos(g, all)
  const sumUp = () => {
    const missing = g.repos === undefined || isFailed(g.repos) ? [] : g.repos.filter(r => !g.summaries.got.has(r))
    return sweep($, g.summaries, missing, repo => orFailed('git log', () => repoSummary(io, repo)), REDRAW_EVERY)
  }
  if (g.repos === undefined && g.finding === undefined) {
    const run = {}
    g.finding = run
    void (async () => {
      const found = await orFailed('find', () => findRepos(io, names.cwd))
      // a find that failed still lists the touched repos on disk
      const listed = isFailed(found) ? [] : found
      const extra: string[] = []
      for (const r of touched) if (!listed.includes(r) && (await onDisk(io, r))) extra.push(r)
      if (g.finding !== run) return
      g.finding = undefined
      g.repos = isFailed(found) && extra.length === 0 ? found : [...listed, ...extra]
      redraw($)
      await sumUp()
    })()
  } else void sumUp()
  return repoRows(g.repos, g.summaries.got, new Set(touched), names, g.finding !== undefined || g.summaries.run !== undefined)
}

// The repo page `ui` shows: its tree and the sub-page's rows, and the commit or stash the
// diff pages are about once git has said it is there.
export function repoPage($: Host, g: GitPages, ui: JarvisUi, name: string): Pick<CommitsCtx, 'repo' | 'diff' | 'stashDiff'> {
  const repo = ui.commitRepo ?? ''
  const { page, commitRef: ref } = ui
  if (repo === '' || (page !== 'commitTree' && page !== 'commitDiff' && page !== 'stashDiff')) return {}
  const io = ioOf($)
  const view: RepoView = ui.repoView ?? 'log'
  const keyOf = (kind: string, id = '') => `${kind}\0${repo}\0${id}`
  const askRepo = <T,>(kind: string, id: string, what: string, f: () => Promise<T | Failed>) => askGit<T>($, g, keyOf(kind, id), what, f)
  const pick = <T,>(list: readonly T[] | Failed | undefined, hit: (x: T) => boolean): T | undefined =>
    list === undefined || isFailed(list) ? undefined : list.find(hit)
  const shownFile = <T extends { path: string }>(files: readonly T[] | Failed | undefined): T | undefined =>
    pick(files, f => f.path === ui.commitFile) ?? pick(files, () => true)
  const askStashes = () => askRepo<StashInfo[]>('s', '', 'git stash', () => stashesOf(io, repo))
  // what git last said of a sub-page, counted; undefined until it has answered, or when it failed
  const countOf = <T,>(kind: string, n: (x: T) => number): number | undefined => {
    const hit = g.answers.get(keyOf(kind)) as T | Failed | undefined
    return hit === undefined || isFailed(hit) ? undefined : n(hit)
  }

  const tree = askRepo<CommitTree>('t', ref ?? '', 'git log', () => commitTreeOf(io, repo, ref))
  const commit = page !== 'commitDiff' || tree === undefined || isFailed(tree) ? undefined : tree.commits.find(c => c.sha === ui.commitSha)
  const stash = page === 'stashDiff' ? pick(askStashes(), s => s.sha === ui.stashSha) : undefined
  const files = commit && askRepo<CommitFile[]>('f', commit.sha, 'git diff', () => commitFiles(io, repo, commit))
  const file = shownFile(files)
  const stashed = stash && askRepo<StashFile[]>('sf', stash.sha, 'git stash', () => stashFiles(io, repo, stash.sha))
  const stashedFile = shownFile(stashed)
  // the tree page, or a diff page whose commit or stash is not there, which draws the tree page
  const onTree = !commit && !stash
  const shown = (v: RepoView) => onTree && view === v
  return {
    repo: {
      path: repo,
      name,
      tree,
      view,
      ref,
      remotes: onTree ? askRepo<Remotes>('r', '', 'git remote', () => remotesOf(io, repo)) : undefined,
      fetching: g.fetching.has(repo),
      fetchError: g.fetchError.get(repo),
      branches: shown('branches') ? askRepo<BranchList>('b', '', 'git for-each-ref', () => branchesOf(io, repo)) : undefined,
      stashes: shown('stash') || page === 'stashDiff' ? askStashes() : undefined,
      worktrees: shown('worktrees') ? askRepo<WorktreeRow[]>('w', '', 'git worktree', () => worktreesOf(io, repo)) : undefined,
      counts: {
        branches: countOf<BranchList>('b', b => b.total),
        stash: countOf<StashInfo[]>('s', s => s.length),
        worktrees: countOf<WorktreeRow[]>('w', w => w.length),
      },
      goneOpen: ui.goneOpen === true,
      remoteOpen: ui.remoteOpen === true,
    },
    ...(commit && {
      diff: {
        commit,
        files,
        file,
        rows: file && askRepo<DiffRow[]>('d', `${commit.sha}\0${file.path}`, 'git diff', () => commitFileDiff(io, repo, commit, file.path)),
      },
    }),
    ...(stash && {
      stashDiff: {
        stash,
        files: stashed,
        file: stashedFile,
        rows:
          stashedFile &&
          askRepo<DiffRow[]>('sd', `${stash.sha}\0${stashedFile.path}`, 'git diff', () => stashFileDiff(io, repo, stash.sha, stashedFile)),
      },
    }),
  }
}

// Fetches `repo` in the background, once at a time: when done the repo and its other
// worktrees are asked again, a /clear since included (what was read after it predates the
// fetch); when not the reason is kept until the next fetch or 重新整理, unless a /clear came
// since. A /clear does not stop the fetch: until it ends no other one starts.
export async function fetchInto($: Host, g: GitPages, repo: string): Promise<void> {
  if (repo === '' || g.fetching.has(repo)) return
  g.fetching.add(repo)
  g.fetchError.delete(repo)
  redraw($)
  const mine = g.commitsKept
  const out = await orFailed('fetch', () => fetchRepo(ioOf($, FETCH_TIMEOUT_MS), repo))
  g.fetching.delete(repo)
  if (isFailed(out)) {
    if (g.commitsKept === mine) g.fetchError.set(repo, out.error)
  } else {
    for (const r of (await quiet(() => sameRepoPaths(ioOf($), repo))) ?? [repo]) {
      dropSummary(g, r)
      dropKeys(g, r)
    }
  }
  redraw($)
}

// Notes the repos a Bash line run in `shell` touched: `shell` itself when it is below the
// session's `cwd` (a bare `touch a.txt` names no path), and each path under `cwd` the line
// names that exists, a file standing for its directory. A reset while it looks stores nothing.
export async function noteBash(
  $: Host,
  g: GitPages,
  command: unknown,
  shell: string,
  names: Names,
  repoCache: Map<string, string | null>,
): Promise<void> {
  if (typeof command !== 'string') return
  const mine = g.session
  const io = ioOf($)
  const paths = bashPaths(command, shell, names.home, names.cwd)
  if (names.cwd !== '' && shell.startsWith(`${names.cwd}/`) && !paths.includes(shell)) paths.unshift(shell)
  for (const path of paths) {
    const s = await io.stat(path)
    if (s === undefined) continue
    // repoOf walks up from the directory holding its argument
    const repo = await repoOf(io, s.kind === 'dir' ? `${path}/` : path, repoCache)
    if (repo !== null && g.session === mine) g.bashRepos.add(repo)
  }
}

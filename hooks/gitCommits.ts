import { dirOf } from './changes'
import { GIT, answered, diffOf, failed, git, gitLine, parseNumstatZ } from './gitDiff'
import type { DiffRow, Failed, NumstatRow, Run } from './gitDiff'
import { t } from './i18n'
import { linesOf, recordsOf, shortRef, unixMs } from './repoViews'

export const FIND = '/usr/bin/find'
// how deep under the session directory a repo's .git is looked for
export const FIND_DEPTH = 4
// the commits a repo's tree page shows
export const MAX_COMMITS = 40
// the unpushed commits a repo's tree page marks
export const MAX_UNPUSHED = 1000

// `time`: when it was committed, in ms; `refs`: `%D` with --decorate=full, split
export type CommitInfo = { sha: string; parents: string[]; author: string; time: number; refs: string[]; subject: string }

// a repo as its list row shows it: the branch HEAD is on (its short sha when detached), the
// commits ahead of its upstream (absent without one), and when its last commit was made
export type RepoSummary = { branch: string; ahead?: number; time: number }

// a repo's newest commits, its upstream's among them, and those not pushed to it (at most
// MAX_UNPUSHED); `unpushedFailed`: it has an upstream but git could not say what is unpushed
export type CommitTree = { branch: string; upstream?: string; ahead: number; commits: CommitInfo[]; unpushed: string[]; unpushedFailed?: true }

export type CommitFile = NumstatRow

const LOG_FORMAT = '--format=%H%x00%P%x00%an%x00%ct%x00%D%x00%s%x1e'

export function findArgv(cwd: string): string[] {
  return [
    FIND, cwd, '-maxdepth', String(FIND_DEPTH),
    '(', '-name', 'node_modules', '-o', '-name', 'Library', '-o', '-name', '.Trash', '-o', '-name', '.cache', '-o', '-path', '*/.claude/worktrees', ')',
    '-prune', '-o', '-name', '.git', '-print', '-prune',
  ]
}

export function parseFound(stdout: string): string[] {
  const out = new Set<string>()
  for (const line of stdout.split('\n')) if (line.endsWith('/.git')) out.add(dirOf(line))
  return [...out].sort()
}

export async function findRepos(io: Run, cwd: string): Promise<string[] | Failed> {
  const r = cwd === '' ? undefined : await io.run(findArgv(cwd))
  const repos = parseFound(r?.stdout ?? '')
  // find exits 1 on a directory it may not read, what it found still printed
  return repos.length === 0 && r?.exitCode !== 0 ? { error: t('repo.notFound') } : repos
}

export function parseRefs(d: string): string[] {
  return d.split(',').map(s => s.trim()).filter(s => s !== '')
}

export function parseLog(stdout: string): CommitInfo[] {
  return recordsOf(stdout, 6).flatMap(([sha = '', parents = '', author = '', ct = '', refs = '', ...subject]) => {
    if (!/^[0-9a-f]{7,}$/.test(sha)) return []
    return [{ sha, parents: parents.split(' ').filter(p => p !== ''), author, time: unixMs(ct), refs: parseRefs(refs), subject: subject.join(' ') }]
  })
}

const headBranch = (refs: readonly string[]): string | undefined => {
  const head = refs.find(r => r.startsWith('HEAD -> '))
  return head === undefined ? undefined : head.slice('HEAD -> '.length).replace(/^refs\/heads\//, '')
}

// the branch HEAD is on, its short sha when detached; the logged commits may not reach HEAD
const headName = async (io: Run, repo: string): Promise<string | undefined> =>
  (await gitLine(io, repo, 'symbolic-ref', '--short', '-q', 'HEAD')) || (await gitLine(io, repo, 'rev-parse', '--short', 'HEAD')) || undefined

export async function repoSummary(io: Run, repo: string): Promise<RepoSummary | Failed> {
  const r = await git(io, repo, 'log', '-1', '--decorate=full', '--format=%ct%x00%h%x00%D', 'HEAD')
  if (!answered(r)) return failed('git log')
  const [ct = '', short = '', refs = ''] = r.stdout.replace(/\n+$/, '').split('\x00')
  const ahead = await gitLine(io, repo, 'rev-list', '--count', '@{u}..HEAD')
  return { branch: headBranch(parseRefs(refs)) ?? short, ...(ahead !== undefined ? { ahead: Number(ahead) || 0 } : {}), time: unixMs(ct) }
}

// `ref`: a full refname to log instead of HEAD, with its own upstream (a remote branch has none);
// `@{u}` takes a branch's short name, a full refname is `no such branch` to git
const upstreamSpec = (ref: string | undefined): string | undefined =>
  ref === undefined ? '@{u}' : ref.startsWith('refs/heads/') ? `${shortRef(ref)}@{u}` : undefined

export async function commitTreeOf(io: Run, repo: string, ref?: string): Promise<CommitTree | Failed> {
  const tip = ref ?? 'HEAD'
  const spec = upstreamSpec(ref)
  const upstream = (spec && (await gitLine(io, repo, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', spec))) || undefined
  const r = await git(io, repo, 'log', '--topo-order', '--decorate=full', '-n', String(MAX_COMMITS), LOG_FORMAT, tip, ...(upstream ? [upstream] : []))
  if (!answered(r)) return failed('git log')
  const commits = parseLog(r.stdout)
  let unpushed: string[] = []
  let unpushedFailed = false
  if (upstream !== undefined) {
    const p = await gitLine(io, repo, 'rev-list', `${upstream}..${tip}`)
    unpushed = linesOf(p ?? '').slice(0, MAX_UNPUSHED)
    unpushedFailed = p === undefined
  }
  const refs = commits.flatMap(c => c.refs)
  const branch =
    ref !== undefined ? shortRef(ref) : ((await headName(io, repo)) ?? headBranch(refs) ?? (refs.includes('HEAD') ? '(detached)' : '?'))
  return { branch, ...(upstream !== undefined ? { upstream } : {}), ahead: unpushed.length, commits, unpushed, ...(unpushedFailed ? { unpushedFailed: true as const } : {}) }
}

// what prints a commit's change against its first parent; a root commit's is the whole of it
const changeArgv = (repo: string, c: Pick<CommitInfo, 'sha' | 'parents'>, ...out: string[]): string[] => {
  const [p] = c.parents
  return [GIT, '-C', repo, ...(p === undefined ? ['show', ...out, '--no-renames', '--format='] : ['diff', ...out, '--no-renames', p]), c.sha]
}

export async function commitFiles(io: Run, repo: string, c: Pick<CommitInfo, 'sha' | 'parents'>): Promise<CommitFile[] | Failed> {
  const r = await io.run(changeArgv(repo, c, '--numstat', '-z'))
  return answered(r) ? parseNumstatZ(r.stdout.replace(/^\n+/, '')) : failed('git diff')
}

export const commitFileDiff = (io: Run, repo: string, c: Pick<CommitInfo, 'sha' | 'parents'>, path: string): Promise<DiffRow[] | Failed> =>
  diffOf(io, [...changeArgv(repo, c, '--no-color'), '--', path])

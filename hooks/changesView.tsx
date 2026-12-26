import type { JarvisChange } from '../types'
import { relPath, repoName } from './changes'
import type { ChangeMode } from './changes'
import { isFailed } from './gitDiff'
import type { DiffRow, Failed, FileStat, Unpushed } from './gitDiff'
import { t } from './i18n'
import { THEME, fitCells, padCells } from './jarvis'

export const MAX_LISTED = 200
export const MAX_DIFF_ROWS = 2000

export type DiffSeg = { t: string; color?: string; bold?: boolean }

// One file row: its key (what a press opens), its path, the label drawn, who changed it,
// its counts, a word instead of them when they cannot say (二進位, an error), a word before
// them (已刪除, 對 HEAD), whether it is deleted (its removed lines alone shown), and whether
// git has not answered yet.
export type ChangeEntry = {
  key: string
  path: string
  label: string
  actors: string[]
  add: number
  del: number
  binary: boolean
  note?: string
  mark?: string
  deleted?: boolean
  pending: boolean
}

// `removed`: a repo no longer on disk (a removed worktree, a deleted checkout), drawn as one line saying how many of its files
// the session changed, none listed.
export type ChangeGroup = {
  key: string
  name: string
  removed?: number
  ahead?: number
  error?: string
  note?: string
  entries: ChangeEntry[]
  add: number
  del: number
  pending: boolean
}

export type ChangesView = { mode: ChangeMode; groups: ChangeGroup[]; pending: boolean; total: number }

const emptyGroup = (key: string, name: string): ChangeGroup => ({ key, name, entries: [], add: 0, del: 0, pending: false })

const emptyEntry = (key: string, path: string, label: string, actors: string[]): ChangeEntry =>
  ({ key, path, label, actors, add: 0, del: 0, binary: false, pending: false })

// `gone`: the changed files and repo roots no longer on disk. A file outside git that
// is gone was scratch and is not listed; a removed repo's files are only counted.
// The counts a group's rows show add up to the group's.
export function sessionGroups(
  list: readonly JarvisChange[],
  stats: ReadonlyMap<string, FileStat | Failed>,
  names: { cwd: string; home: string },
  gone: ReadonlySet<string> = new Set(),
): ChangeGroup[] {
  const groups: ChangeGroup[] = []
  for (const c of list.slice(0, MAX_LISTED)) {
    const s = stats.get(c.path)
    if (c.repo === null && (gone.has(c.path) || (s !== undefined && !isFailed(s) && s.deleted))) continue
    const key = c.repo ?? ''
    let g = groups.find(x => x.key === key)
    if (!g) {
      const where = c.repo !== null && c.worktree === undefined ? /^(.*?)\/(?:\.claude\/worktrees|\.worktrees)\/([^/]+)/.exec(c.repo) : null
      const wtName = c.worktree ?? where?.[2]
      const own = wtName !== undefined ? `worktree ${wtName}` : repoName(c.repo, names.cwd, names.home)
      const removed = c.repo !== null && gone.has(key)
      const main = c.repo !== null && c.worktree !== undefined ? c.mainRepo : where?.[1] || undefined
      const name = !removed && main !== undefined && wtName !== undefined ? `${repoName(main, names.cwd, names.home)} · ${own}` : own
      g = { ...emptyGroup(key, name), ...(removed ? { removed: 0 } : {}) }
      groups.push(g)
    }
    if (g.removed !== undefined) {
      g.removed += 1
      continue
    }
    const e: ChangeEntry = { ...emptyEntry(`s:${c.path}`, c.path, relPath(c.path, c.repo, names.home), c.actors), pending: s === undefined }
    g.entries.push(e)
    if (isFailed(s)) e.note = s.error
    else if (s?.binary) Object.assign(e, { binary: true, note: t('common.binary') })
    else if (s) {
      if (s.deleted) Object.assign(e, { mark: t('changes.deleted'), deleted: true })
      else if (s.vsHead) e.mark = t('changes.vsHead')
      e.add = s.deleted ? 0 : s.add
      e.del = s.del
      g.add += e.add
      g.del += e.del
    }
    g.pending = g.pending || s === undefined
  }
  return groups
}

export function unpushedGroups(
  repos: readonly string[],
  results: ReadonlyMap<string, Unpushed | Failed>,
  list: readonly JarvisChange[],
  names: { cwd: string; home: string },
): ChangeGroup[] {
  return repos.map(repo => {
    const g = emptyGroup(repo, repoName(repo, names.cwd, names.home))
    const r = results.get(repo)
    if (r === undefined) return { ...g, pending: true }
    if (isFailed(r)) return { ...g, error: r.error }
    const entries = r.files.slice(0, MAX_LISTED).map((f): ChangeEntry => {
      const label = `${relPath(f.path, repo, names.home)}${f.untracked ? t('changes.untracked') : ''}`
      return {
        ...emptyEntry(`u:${f.path}`, f.path, label, list.find(c => c.path === f.path)?.actors ?? []),
        add: f.add,
        del: f.del,
        ...(f.binary ? { binary: true, note: t('common.binary') } : {}),
      }
    })
    return {
      ...g,
      ...(r.ahead > 0 ? { ahead: r.ahead } : {}),
      ...(r.note !== undefined ? { note: r.note } : {}),
      entries,
      add: entries.reduce((n, e) => n + e.add, 0),
      del: entries.reduce((n, e) => n + e.del, 0),
    }
  })
}

const digits = (n: number) => String(Math.max(1, n)).length

type NumberedRow = Extract<DiffRow, { kind: 'add' | 'del' | 'ctx' }>
const numbered = (r: DiffRow): r is NumberedRow => r.kind !== 'hunk' && r.kind !== 'note'

// a diff line as drawn: no CR a CRLF file leaves, tabs as spaces so its width is known
const shownText = (text: string) => text.replace(/\r$/, '').replace(/\t/g, '    ')

// A diff's rows as lines `width` wide: old and new line numbers, then the sign and text,
// added in green, removed in red, hunk headers and notes in the frame color.
export function diffLines(rows: readonly DiffRow[], width: number): DiffSeg[][] {
  const shown = rows.slice(0, MAX_DIFF_ROWS)
  const top = shown.reduce((n, r) => (numbered(r) ? Math.max(n, r.old ?? 0, r.new ?? 0) : n), 0)
  const numW = digits(top)
  const gutter = numW * 2 + 2
  const textW = Math.max(1, width - gutter - 1)
  const out = shown.map((r): DiffSeg[] => {
    if (!numbered(r)) return [{ t: fitCells(shownText(r.text), width), color: THEME.frame }]
    const num = (n: number | undefined) => padCells(n === undefined ? '' : String(n), numW, 'right')
    const gut: DiffSeg = { t: `${num(r.old)} ${num(r.new)} `, color: THEME.muted }
    const sign = r.kind === 'add' ? '+' : r.kind === 'del' ? '-' : ' '
    const color = r.kind === 'add' ? THEME.success : r.kind === 'del' ? THEME.error : undefined
    return [gut, { t: fitCells(`${sign}${shownText(r.text)}`, textW + 1), ...(color ? { color } : {}) }]
  })
  if (rows.length > MAX_DIFF_ROWS) out.push([{ t: fitCells(t('changes.moreLines', { n: rows.length - MAX_DIFF_ROWS }), width), color: THEME.frame }])
  return out
}

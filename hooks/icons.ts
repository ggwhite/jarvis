import type { Role } from './jarvis'

// Nerd Font glyphs (Private Use Area). cellWidth counts one cell each, but a terminal may
// draw one across two, so every icon is followed by a space: `withIcon` keeps that rule.

// Claude Desktop's font has no Nerd Font glyphs: its pane draws these in their place
export const EMOJI_OF: Record<string, string> = {}

// a glyph, and the emoji Desktop draws for it
const icon = (glyph: string, emoji: string): string => {
  EMOJI_OF[glyph] = emoji
  return glyph
}

export const TAB_ICON = {
  now: icon('\uf0e4', '📊'),
  log: icon('\uf03a', '📜'),
  stats: icon('\uf080', '📈'),
  fleet: icon('\uf135', '🚀'),
  changes: icon('\uf47f', '✏️'),
  tasks: icon('\uf0ae', '✅'),
  lessons: icon('\uf0eb', '💡'),
} as const

export const TITLE_ICON = {
  main: icon('\uf120', '💻'),
  dispatch: icon('\uf1d8', '📨'),
  models: icon('\uf4bc', '🧠'),
  agents: icon('\uf0c0', '👥'),
  inflight: icon('\uf013', '⚙️'),
  recent: icon('\uf1da', '🕘'),
  log: TAB_ICON.log,
  fleet: TAB_ICON.fleet,
} as const

export const SECTION_ICON = {
  reactor: icon('\uf0e7', '⚡'),
  burn: icon('\uf06d', '🔥'),
  legion: icon('\uf132', '🚩'),
} as const

export const PHASE_ICON = {
  waiting: icon('\uf252', '⏳'),
  complete: icon('\uf058', '✅'),
  failed: icon('\uf057', '❌'),
} as const

export const ROLE_ICON: Record<Role, string> = {
  Explore: icon('\uf002', '🔍'),
  clerk: icon('\uf0ea', '🧰'),
  worker: icon('\uf0ad', '🔧'),
  verifier: SECTION_ICON.legion,
  fork: icon('\uf402', '🔱'),
  workflow: icon('\uf0e8', '🔄'),
  other: icon('\uf007', '👤'),
}

export const CHANGE_ICON = {
  repo: icon('\uf401', '📁'),
} as const

// a task's status: waiting, running, done
export const TASK_ICON = {
  pending: icon('\uf10c', '○'),
  in_progress: icon('\uf192', '◉'),
  completed: PHASE_ICON.complete,
} as const

// what a request came to, after its title
export const RESULT_ICON = icon('\uf061', '→')

// a commit tree's nodes (the plain and HEAD ones are not PUA glyphs: no space after them),
// and the branch and tag marks before a ref's name
export const COMMIT_ICON = {
  node: '●',
  head: '◉',
  merge: icon('\uf419', '⑂'),
  branch: icon('\ue725', '⎇'),
  tag: icon('\uf02b', '🏷️'),
  remote: icon('\uf0c2', '☁️'),
} as const

export const withIcon = (icon: string, text: string): string => `${icon} ${text}`

const PUA = /[-]/g

export const forDesktop = (s: string): string => s.replace(PUA, ch => EMOJI_OF[ch] ?? '•')

// A drawn tree for a surface without Nerd Font: every string converted but the keys and the
// press handles; an Svg is left whole, its source and words already plain.
export function desktopTree<T>(n: T): T {
  if (typeof n === 'string') return forDesktop(n) as T
  if (Array.isArray(n)) return n.map(x => desktopTree(x)) as T
  if (n !== null && typeof n === 'object') {
    if ((n as { type?: unknown }).type === 'Svg') return n
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(n)) out[k] = k === 'key' || k === 'press' ? v : desktopTree(v)
    return out as T
  }
  return n
}

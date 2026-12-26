// Values read from files and tool inputs, whose shape nothing promises.

export const DAY_MS = 86_400_000

export const str = (v: unknown): string => (typeof v === 'string' ? v : '')
export const finite = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
export const num = (v: unknown): number => finite(v) ?? 0
export const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined

export const twoDigits = (n: number): string => String(n).padStart(2, '0')

/** Local calendar day, `YYYY-MM-DD`. */
export function dayKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${twoDigits(d.getMonth() + 1)}-${twoDigits(d.getDate())}`
}

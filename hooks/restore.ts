import type { EngineInterface } from 'claude-code'

import type { JarvisAgent, JarvisChange, JarvisMain, JarvisTaskBoard } from '../types'
import { CREATED, UNKNOWN } from './changes'
import { ioOf } from './host'
import { loseRunning } from './jarvis'
import { EMPTY_BOARD, dropTurns } from './tasks'

// The values that last with the transcript, as the engine writes them back.
export const KEPT_KEYS = ['agents', 'main', 'events', 'eventTotal', 'tasks', 'changes'] as const

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

// A kept value as it stands once the process that wrote it is gone: nothing runs any more, and a
// cached original may have been cleaned away. The transcript is a file anyone may have edited:
// a value of another shape is left out, for an empty one.
export async function settled($: Pick<EngineInterface, 'fs' | 'process'>, key: (typeof KEPT_KEYS)[number], value: unknown): Promise<unknown> {
  switch (key) {
    case 'agents':
      return Array.isArray(value) ? loseRunning(value as JarvisAgent[]) : []
    case 'main':
      return isRecord(value) ? { ...(value as JarvisMain), isRunning: false } : undefined
    case 'events':
      return Array.isArray(value) ? value : []
    case 'eventTotal':
      return typeof value === 'number' ? value : 0
    case 'tasks':
      return isRecord(value) && Array.isArray(value['items']) && typeof value['nextItem'] === 'number' ? dropTurns(value as JarvisTaskBoard) : EMPTY_BOARD
    case 'changes': {
      if (!Array.isArray(value)) return []
      const io = ioOf($)
      return Promise.all(
        (value as JarvisChange[]).map(async c =>
          c.orig === UNKNOWN || c.orig === CREATED || (await io.stat(c.orig)) !== undefined ? c : { ...c, orig: UNKNOWN },
        ),
      )
    }
  }
}

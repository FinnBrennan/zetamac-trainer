// Pure helpers for the profile page. Kept out of page.tsx so they can be unit tested.

import type { OpKey } from '../../types'

export type BestGameProblem = {
  seq: number
  latency_ms: number | null
  solved_ms: number | null
  op: OpKey
  a: number
  b: number
  answer: number
}

/**
 * Stats for the "Best Game" card. Unsolved problems (solved_ms null) are excluded
 * from both the count and the average. Previously they were counted, and their
 * missing latency was averaged in as 0 ms.
 */
export function bestGameStats(problems: BestGameProblem[]) {
  const solved = problems.filter(p => p.solved_ms != null && p.latency_ms != null)
  const avgMs = solved.length
    ? solved.reduce((sum, p) => sum + (p.latency_ms as number), 0) / solved.length
    : null
  return { solved, solvedCount: solved.length, avgMs }
}

export type BandRow = {
  op: OpKey
  band_a_min: number
  band_a_max: number
  band_b_min: number
  band_b_max: number
}

/**
 * Human label for a weakness band. The pipeline stores the operand bands in the
 * same order the engine uses them:
 *   add/mul: a x b
 *   sub:     band_a is the subtrahend, band_b is the answer  ->  "answer X, subtract Y"
 *   div:     band_a is the divisor,    band_b is the answer  ->  "÷ Y, answer X"
 */
export function bandLabel(w: BandRow, symbols: Record<OpKey, string>): string {
  const a = `${w.band_a_min}–${w.band_a_max}`
  const b = `${w.band_b_min}–${w.band_b_max}`
  if (w.op === 'sub') return `answer ${b} · subtract ${a}`
  if (w.op === 'div') return `${symbols.div} ${a} · answer ${b}`
  return `${a} ${symbols[w.op]} ${b}`
}

/** Calendar-day check in the viewer's local time, for the "Best" card's "today" note. */
export function isSameLocalDay(iso: string | null, now: Date = new Date()): boolean {
  if (!iso) return false
  return new Date(iso).toDateString() === now.toDateString()
}

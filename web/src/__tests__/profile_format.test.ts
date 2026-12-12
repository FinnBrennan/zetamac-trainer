import { describe, expect, it } from 'vitest'
import { bandLabel, bestGameStats, isSameLocalDay } from '../lib/profile/format'

const SYMBOLS = { add: '+', sub: '−', mul: '×', div: '÷' } as const

describe('bestGameStats', () => {
  it('counts only solved problems and averages only their latency', () => {
    const problems = [
      { seq: 0, latency_ms: 1000, solved_ms: 1000, op: 'add' as const, a: 1, b: 1, answer: 2 },
      { seq: 1, latency_ms: 3000, solved_ms: 3000, op: 'add' as const, a: 1, b: 1, answer: 2 },
      // unsolved: no latency, must not count and must not pull the average toward 0
      { seq: 2, latency_ms: null, solved_ms: null, op: 'div' as const, a: 8, b: 2, answer: 4 },
    ]
    const s = bestGameStats(problems)
    expect(s.solvedCount).toBe(2)
    expect(s.avgMs).toBe(2000)
  })

  it('returns no average when nothing was solved', () => {
    const s = bestGameStats([{ seq: 0, latency_ms: null, solved_ms: null, op: 'mul', a: 2, b: 2, answer: 4 }])
    expect(s.solvedCount).toBe(0)
    expect(s.avgMs).toBeNull()
  })
})

describe('bandLabel', () => {
  const base = { band_a_min: 42, band_a_max: 51, band_b_min: 82, band_b_max: 91 }
  it('reads subtraction as answer and subtrahend, not as a - b', () => {
    expect(bandLabel({ ...base, op: 'sub' }, SYMBOLS)).toBe('answer 82–91 · subtract 42–51')
  })
  it('reads division as divisor and answer', () => {
    expect(bandLabel({ ...base, band_a_min: 5, band_a_max: 5, band_b_min: 72, band_b_max: 81, op: 'div' }, SYMBOLS))
      .toBe('÷ 5–5 · answer 72–81')
  })
  it('keeps the plain a op b form for add and mul', () => {
    expect(bandLabel({ ...base, band_a_min: 11, band_a_max: 11, band_b_min: 12, band_b_max: 21, op: 'mul' }, SYMBOLS))
      .toBe('11–11 × 12–21')
  })
})

describe('isSameLocalDay', () => {
  it('is true only for the same local calendar day', () => {
    const now = new Date(2026, 11, 13, 10, 0, 0)
    expect(isSameLocalDay(new Date(2026, 11, 13, 1, 0, 0).toISOString(), now)).toBe(true)
    expect(isSameLocalDay(new Date(2026, 11, 12, 23, 0, 0).toISOString(), now)).toBe(false)
    expect(isSameLocalDay(null, now)).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { bestRound, personalBest, roundsByMonth, scoreTrend } from './round-lists'

const r = (id: string, total_score: number | null, extra: object = {}) => ({ id, played_at: `2026-11-${id.padStart(2, '0')}`, total_score, ...extra })
const partial = { hole_count: 18, hole_scores: [{ score: 4, holes: { number: 1 } }] }

describe('bestRound', () => {
  it('finds the lowest whole-round score in the window, newest first in', () => {
    expect(bestRound([r('3', 90), r('2', 84), r('1', 88)])).toMatchObject({ id: '2', score: 84, of: 3, isNewest: false })
  })

  it('says when the newest round is the best', () => {
    expect(bestRound([r('3', 82), r('2', 84)])).toMatchObject({ id: '3', isNewest: true })
  })

  it('gives a tie to the newer round', () => {
    expect(bestRound([r('3', 84), r('2', 84)])).toMatchObject({ id: '3', isNewest: true })
  })

  it('leaves out partial rounds and unscored ones', () => {
    expect(bestRound([r('4', 40, partial), r('3', 0), r('2', 86), r('1', 88)])).toMatchObject({ id: '2', of: 2, isNewest: true })
  })

  it('reads only the newest `window` whole rounds', () => {
    expect(bestRound([r('3', 90), r('2', 88), r('1', 70)], 2)).toMatchObject({ id: '2', of: 2 })
  })

  it('compares 18-hole rounds only by default; 9-hole rounds on their own (#1926)', () => {
    expect(bestRound([r('3', 88), r('2', 42, { hole_count: 9 }), r('1', 86)])).toMatchObject({ id: '1', of: 2 })
    // A 9 as the newest whole round no longer turns the best into a 9 (#1917 check).
    const mixed = [r('3', 44, { hole_count: 9 }), r('2', 80), r('1', 42, { hole_count: 9 }), r('0', 84)]
    expect(bestRound(mixed)).toMatchObject({ id: '2', score: 80, of: 2 })
    expect(bestRound(mixed, 20, 9)).toMatchObject({ id: '1', score: 42, of: 2 })
  })

  it('is null under two whole rounds', () => {
    expect(bestRound([r('1', 80)])).toBeNull()
  })
})

describe('scoreTrend', () => {
  it('runs oldest to newest over whole scored rounds, with a three-round average', () => {
    const t = scoreTrend([r('4', 84), r('3', 90, partial), r('2', 88), r('1', 92), r('0', 0)])
    expect(t).toEqual({
      axis: { lo: 80, hi: 95, ticks: [80, 85, 90, 95] },
      points: [
        { id: '1', date: '2026-11-01', score: 92, avg3: null },
        { id: '2', date: '2026-11-02', score: 88, avg3: null },
        { id: '4', date: '2026-11-04', score: 84, avg3: 88 },
      ],
      average: 88,
    })
  })

  it('is null under two rounds', () => {
    expect(scoreTrend([r('1', 80)])).toBeNull()
  })
})

describe('roundsByMonth', () => {
  it('breaks the list by month, newest first, with count and whole-round average', () => {
    const m = roundsByMonth([
      { id: 'a', played_at: '2026-11-20', total_score: 88 },
      { id: 'b', played_at: '2026-11-02', total_score: 91 },
      { id: 'c', played_at: '2026-10-30', total_score: 40, ...partial },
    ])
    expect(m.map(({ title, count, average, data }) => ({ title, count, average, ids: data.map((x) => x.id) }))).toEqual([
      { title: 'November 2026', count: 2, average: 89.5, ids: ['a', 'b'] },
      { title: 'October 2026', count: 1, average: null, ids: ['c'] },
    ])
  })

  it('reads a date-only played_at as the local day (#914)', () => {
    expect(roundsByMonth([{ id: 'a', played_at: '2026-11-01', total_score: 80 }])[0]!.title).toBe('November 2026')
  })
})

describe('personalBest', () => {
  const at = (id: string, score: number, course: string, extra: object = {}) => r(id, score, { course_id: course, ...extra })
  const mine = (score: number, length = 18) => ({ id: 'new', courseId: 'hefner', score, length })

  it("is 'ever' when the round beats every other whole round of its length", () => {
    expect(personalBest([at('2', 84, 'pebble'), at('1', 88, 'hefner')], mine(82))).toBe('ever')
  })

  it("is 'course' when it beats only the rounds at its course", () => {
    expect(personalBest([at('2', 80, 'pebble'), at('1', 88, 'hefner')], mine(82))).toBe('course')
  })

  it('is null on a tie, a worse score, or nothing to beat', () => {
    expect(personalBest([at('1', 82, 'hefner')], mine(82))).toBeNull()
    expect(personalBest([at('1', 80, 'hefner')], mine(82))).toBeNull()
    expect(personalBest([], mine(82))).toBeNull()
  })

  it('leaves out the round itself, other lengths, partials and unscored rounds', () => {
    expect(personalBest([r('new', 82), at('1', 40, 'hefner', { hole_count: 9 }), at('2', 0, 'hefner')], mine(82))).toBeNull()
    expect(personalBest([at('3', 70, 'hefner', partial), at('1', 90, 'hefner')], mine(82))).toBe('ever')
    expect(personalBest([at('1', 44, 'hefner', { hole_count: 9 })], mine(42, 9))).toBe('ever')
  })
})

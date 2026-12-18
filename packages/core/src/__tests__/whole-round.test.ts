import { describe, expect, it } from 'vitest'
import { isWholeRound, wholeRoundWindow } from '../whole-round'
import { homeSummary } from '../home-summary'
import { bestRound, roundsByMonth, scoreTrend } from '../round-lists'
import { scoringStats, sgAverages, type DetailedRound } from '../stats'

const card = (scores: number[]) => scores.map((score, i) => ({ score, holes: { number: i + 1 } }))
const eighteenHoleCourse = { back_nine: [{ number: 10 }] }
const nineHoleCourse = { back_nine: [] }

describe('isWholeRound (#1907)', () => {
  it('3 holes of an 18-hole course played through is not whole', () => {
    expect(isWholeRound({ hole_count: 3, hole_scores: card([4, 4, 4]), courses: eighteenHoleCourse })).toBe(false)
  })

  it('9 holes of an 18-hole course is not whole', () => {
    expect(isWholeRound({ hole_count: 9, hole_scores: card(Array(9).fill(4)), courses: eighteenHoleCourse })).toBe(false)
  })

  it('a 9 on a 9-hole course stays whole', () => {
    expect(isWholeRound({ hole_count: 9, hole_scores: card(Array(9).fill(4)), courses: nineHoleCourse })).toBe(true)
  })

  it('an 18 on a 9-hole course (the nine twice) stays whole', () => {
    expect(isWholeRound({ hole_count: 18, hole_scores: card(Array(18).fill(4)), courses: nineHoleCourse })).toBe(true)
  })

  it('an 18 played through on an 18-hole course is whole; ended after 9 is not', () => {
    expect(isWholeRound({ hole_count: 18, hole_scores: card(Array(18).fill(4)), courses: eighteenHoleCourse })).toBe(true)
    expect(
      isWholeRound({ hole_count: 18, hole_scores: card([...Array(9).fill(4), ...Array(9).fill(0)]), courses: eighteenHoleCourse }),
    ).toBe(false)
  })

  it('a round from before hole_count with 9 rows on an 18-hole course is not whole', () => {
    expect(isWholeRound({ hole_count: null, hole_scores: card(Array(9).fill(4)), courses: eighteenHoleCourse })).toBe(false)
  })

  it('course not loaded: a 3, 6 or 12 is short of any course; a 9 and an 18 stay whole', () => {
    expect(isWholeRound({ hole_count: 3, hole_scores: card([4, 4, 4]) })).toBe(false)
    expect(isWholeRound({ hole_count: 6, hole_scores: card(Array(6).fill(4)) })).toBe(false)
    expect(isWholeRound({ hole_count: 12, hole_scores: card(Array(12).fill(4)) })).toBe(false)
    expect(isWholeRound({ hole_count: 9, hole_scores: card(Array(9).fill(4)), courses: null })).toBe(true)
    expect(isWholeRound({ hole_count: 18, hole_scores: card(Array(18).fill(4)) })).toBe(true)
  })

  it('a bare total (no rows) counts as whole', () => {
    expect(isWholeRound({ hole_count: 18, hole_scores: [] })).toBe(true)
    expect(isWholeRound({})).toBe(true)
  })
})

describe('wholeRoundWindow', () => {
  const whole = (id: string) => ({ id, hole_scores: card(Array(18).fill(4)) })
  const partial = (id: string) => ({ id, hole_scores: card([...Array(6).fill(5), ...Array(12).fill(0)]) })

  it('runs back to the n-th whole round, keeping partials inside the span', () => {
    const rs = [whole('a'), partial('p1'), whole('b'), partial('p2'), whole('c'), whole('d')]
    expect(wholeRoundWindow(rs, 2).map((r) => r.id)).toEqual(['a', 'p1', 'b'])
    expect(wholeRoundWindow(rs, 3).map((r) => r.id)).toEqual(['a', 'p1', 'b', 'p2', 'c'])
  })

  it('returns everything when there are fewer than n whole rounds', () => {
    expect(wholeRoundWindow([partial('p'), whole('a')], 5).map((r) => r.id)).toEqual(['p', 'a'])
  })

  it('a played-through 3 of an 18 does not use up a slot (#1907)', () => {
    const three = { id: 't', hole_count: 3, hole_scores: card([4, 4, 4]), courses: eighteenHoleCourse }
    expect(wholeRoundWindow([three, whole('a')], 1).map((r) => r.id)).toEqual(['t', 'a'])
  })
})

// The bug hunt's case (#1907): 18-hole rounds around 90, then a 3-hole round of
// 12 on the same 18-hole course. Every round-level number leaves the 12 out.
describe('a 3-hole round on an 18-hole course stays out of round-level stats (#1907)', () => {
  const eighteen = (id: string, played_at: string, total_score: number) => ({
    id,
    played_at,
    total_score,
    sg_total: 0,
    sg_off_tee: 0,
    sg_approach: 0,
    sg_around_green: 0,
    sg_putting: 0,
    hole_count: 18,
    hole_scores: card(Array(18).fill(5)),
    courses: { name: 'Lake Hefner South', ...eighteenHoleCourse },
  })
  const three = {
    ...eighteen('short', '2026-12-18', 12),
    hole_count: 3,
    hole_scores: card([4, 4, 4]),
    sg_total: 0.5,
  }
  const rounds = [three, eighteen('a', '2026-12-10', 88), eighteen('b', '2026-12-03', 92)]

  it('Home average score and window', () => {
    const s = homeSummary(rounds)
    expect(s.avgScore).toBe(90)
    expect(s.whole.map((r) => r.id)).toEqual(['a', 'b'])
  })

  it('Rounds chart, month average and best round', () => {
    expect(scoreTrend(rounds)?.points.map((p) => p.score)).toEqual([92, 88])
    expect(roundsByMonth(rounds)[0]).toMatchObject({ count: 3, average: 90 })
    expect(bestRound(rounds)).toMatchObject({ id: 'a', score: 88, of: 2 })
  })

  it('Insights best round and average', () => {
    const s = scoringStats(rounds as unknown as DetailedRound[])
    expect(s.bestRound).toBe(88)
    expect(s.avgScore).toBe(90)
  })

  it('its SG stays out of SG per round', () => {
    expect(sgAverages(rounds as unknown as DetailedRound[]).putting).toBe(0)
    expect(sgAverages([three] as unknown as DetailedRound[]).putting).toBeNull()
  })
})

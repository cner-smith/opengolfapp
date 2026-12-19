import { describe, expect, it } from 'vitest'
import { isWholeRound, roundSGPer18, sgPer18, wholeRoundLength, wholeRoundWindow, wholeRoundsPhrase } from '../whole-round'
import { homeSummary, nineHoleAverageLine } from '../home-summary'
import { bestRound, roundsByMonth, scoreTrend } from '../round-lists'
import { computeDetailedStats, scoringStats, sgAverages, sgTrend, shortGameStats, type DetailedRound } from '../stats'
import { sgBreakdown, sgCoversPhrase } from '../sg-breakdown'

const card = (scores: number[]) => scores.map((score, i) => ({ score, holes: { number: (i % 18) + 1 } }))
const nineCard = (scores: number[]) => scores.map((score, i) => ({ score, holes: { number: (i % 9) + 1 } }))

describe('wholeRoundLength (#1907, #1926)', () => {
  it('a 3, 6 or 12 played through is no whole round', () => {
    expect(wholeRoundLength({ hole_count: 3, hole_scores: card([4, 4, 4]) })).toBeNull()
    expect(wholeRoundLength({ hole_count: 6, hole_scores: card(Array(6).fill(4)) })).toBeNull()
    expect(wholeRoundLength({ hole_count: 12, hole_scores: card(Array(12).fill(4)) })).toBeNull()
  })

  it('a planned 9 played through is a 9-hole round, on any course', () => {
    expect(wholeRoundLength({ hole_count: 9, hole_scores: card(Array(9).fill(4)) })).toBe(9)
    // The back nine of an 18-hole course: holes 10-18.
    const back = Array.from({ length: 9 }, (_, i) => ({ score: 4, holes: { number: i + 10 } }))
    expect(wholeRoundLength({ hole_count: 9, hole_scores: back })).toBe(9)
  })

  it('a round from before hole_count with 9 rows (holes 1-9) is a 9-hole round', () => {
    expect(wholeRoundLength({ hole_count: null, hole_scores: card(Array(9).fill(4)) })).toBe(9)
  })

  it('an 18 is an 18, also the nine played twice; ended after 9 is none', () => {
    expect(wholeRoundLength({ hole_count: 18, hole_scores: card(Array(18).fill(4)) })).toBe(18)
    expect(wholeRoundLength({ hole_count: 18, hole_scores: nineCard(Array(18).fill(4)) })).toBe(18)
    expect(wholeRoundLength({ hole_count: 18, hole_scores: card([...Array(9).fill(4), ...Array(9).fill(0)]) })).toBeNull()
  })

  it('a 9 short of its nine is none', () => {
    expect(wholeRoundLength({ hole_count: 9, hole_scores: card([...Array(8).fill(4), 0]) })).toBeNull()
  })

  it('a bare total (no rows) reads its stored count, else 18', () => {
    expect(wholeRoundLength({})).toBe(18)
    expect(wholeRoundLength({ hole_count: 18, hole_scores: [] })).toBe(18)
    expect(wholeRoundLength({ hole_count: 9, hole_scores: [] })).toBe(9)
    expect(wholeRoundLength({ hole_count: 3, hole_scores: [] })).toBeNull()
    expect(isWholeRound({})).toBe(true)
  })
})

describe('sgPer18 and roundSGPer18 (#1926)', () => {
  const eighteen = (sg: number | null) => ({ hole_count: 18, hole_scores: card(Array(18).fill(4)), sg })
  const nine = (sg: number | null) => ({ hole_count: 9, hole_scores: card(Array(9).fill(4)), sg })

  it('is the total over the holes played, times 18', () => {
    // +2 over 18 and +2 over 9 = +4 over 27 holes = +2.67 per 18.
    expect(sgPer18([eighteen(2), nine(2)], (r) => r.sg)).toBeCloseTo(8 / 3)
    expect(sgPer18([nine(-1)], (r) => r.sg)).toBe(-2)
    expect(sgPer18([eighteen(-1.5)], (r) => r.sg)).toBe(-1.5)
  })

  it('skips rounds with no value and short rounds; null when nothing counts', () => {
    const short = { hole_count: 3, hole_scores: card([4, 4, 4]), sg: 5 }
    expect(sgPer18([eighteen(1), nine(null), short], (r) => r.sg)).toBe(1)
    expect(sgPer18([nine(null)], (r) => r.sg)).toBeNull()
  })

  it("puts one round's value on the 18-hole scale", () => {
    expect(roundSGPer18(nine(0.5), 0.5)).toBe(1)
    expect(roundSGPer18(eighteen(0.5), 0.5)).toBe(0.5)
    expect(roundSGPer18(nine(null), null)).toBeNull()
  })
})

describe('wholeRoundsPhrase (#1926)', () => {
  const r18 = { hole_count: 18, hole_scores: card(Array(18).fill(4)) }
  const r9 = { hole_count: 9, hole_scores: card(Array(9).fill(4)) }
  it('names 18s as rounds and 9s as nines', () => {
    expect(wholeRoundsPhrase([r18, r18])).toBe('2 rounds')
    expect(wholeRoundsPhrase([r18])).toBe('1 round')
    expect(wholeRoundsPhrase([r18, r9, r18, r9])).toBe('2 rounds and 2 nines')
    expect(wholeRoundsPhrase([r9])).toBe('1 nine')
  })
})

describe('sgCoversPhrase (#1933)', () => {
  const sg = (v: number | null) => ({ sg_off_tee: v, sg_approach: v, sg_around_green: v, sg_putting: v })
  const r18 = (v: number | null) => ({ hole_count: 18, hole_scores: card(Array(18).fill(4)), ...sg(v) })
  const r9 = (v: number | null) => ({ hole_count: 9, hole_scores: card(Array(9).fill(4)), ...sg(v) })

  it('names only the whole rounds with strokes gained, as the numbers read', () => {
    // Two scores-only nines: in the window, out of the SG numbers and caption.
    expect(sgCoversPhrase([r18(1), r9(null), r18(-1), r9(null), r9(0.5)])).toBe('last 2 rounds and 1 nine')
  })

  it('counts a round with any one category, skips a short round', () => {
    const putts = { ...r18(null), sg_putting: 0.4 }
    const short = { hole_count: 3, hole_scores: card([4, 4, 4]), ...sg(1) }
    expect(sgCoversPhrase([putts, short])).toBe('last 1 round')
  })

  it('says so when no whole round has strokes gained', () => {
    expect(sgCoversPhrase([r18(null), r9(null)])).toBe('no rounds with tracked shots yet')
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

  it('a played-through 3 does not use up a slot (#1907); a 9 does (#1926)', () => {
    const three = { id: 't', hole_count: 3, hole_scores: card([4, 4, 4]) }
    const nine = { id: 'n', hole_count: 9, hole_scores: card(Array(9).fill(4)) }
    expect(wholeRoundWindow([three, whole('a')], 1).map((r) => r.id)).toEqual(['t', 'a'])
    expect(wholeRoundWindow([nine, whole('a')], 1).map((r) => r.id)).toEqual(['n'])
  })
})

const round = (id: string, played_at: string, total_score: number, holes: 18 | 9 | 3, sg: number) => ({
  id,
  user_id: 'u',
  played_at,
  completed_at: `${played_at}T20:00:00Z`,
  total_score,
  total_putts: null,
  fairways_hit: null,
  fairways_total: null,
  gir: null,
  sg_total: sg,
  sg_off_tee: sg,
  sg_approach: 0,
  sg_around_green: 0,
  sg_putting: 0,
  hole_count: holes,
  hole_scores: card(Array(holes).fill(5)),
  courses: { name: `Course ${id}` },
})

// The bug hunt's case (#1907): 18-hole rounds around 90, then a 3-hole round of
// 12. Every round-level number leaves the 12 out.
describe('a 3-hole round stays out of round-level stats (#1907)', () => {
  const rounds = [round('short', '2026-12-18', 12, 3, 0.5), round('a', '2026-12-10', 88, 18, 0), round('b', '2026-12-03', 92, 18, 0)]

  it('Home average score and window', () => {
    const s = homeSummary(rounds)
    expect(s.avgScore).toBe(90)
    expect(s.nine).toBeNull()
    expect(s.whole.map((r) => r.id)).toEqual(['a', 'b'])
  })

  it('Rounds chart, month average and best round', () => {
    expect(scoreTrend(rounds)?.points.map((p) => p.score)).toEqual([92, 88])
    expect(roundsByMonth(rounds)[0]).toMatchObject({ count: 3, average: 90, nineAverage: null })
    expect(bestRound(rounds)).toMatchObject({ id: 'a', score: 88, of: 2 })
  })

  it('Insights best round and average; its SG stays out', () => {
    const s = scoringStats(rounds as unknown as DetailedRound[])
    expect(s).toMatchObject({ bestRound: 88, avgScore: 90, nine: null })
    expect(sgAverages(rounds as unknown as DetailedRound[]).offTee).toBe(0)
    expect(sgAverages([rounds[0]] as unknown as DetailedRound[]).offTee).toBeNull()
  })
})

// The owner's rule (#1926): two 18s at 88 and 92 and two 9s at 44 and 46, the
// newest a 9. The 9s count, in their own numbers; SG goes per 18 holes.
describe('9-hole rounds count in their own numbers, never with 18s (#1926)', () => {
  const rounds = [
    round('n2', '2026-12-18', 44, 9, 1),
    round('a', '2026-12-10', 88, 18, 1),
    round('n1', '2026-12-05', 46, 9, 2),
    round('b', '2026-12-03', 92, 18, 3),
  ]
  const detailed = rounds as unknown as DetailedRound[]

  it('Home: the 18 average is 18s only; the 9s get their own; SG per 18 holes', () => {
    const s = homeSummary(rounds)
    expect(s.avgScore).toBe(90)
    expect(s.nine).toEqual({ avgScore: 45, rounds: 2 })
    expect(s.whole.map((r) => r.id)).toEqual(['n2', 'a', 'n1', 'b'])
    // Off the tee: 1 + 1 + 2 + 3 = 7 strokes over 54 holes = 2.33 per 18.
    expect(s.areas.find((a) => a.key === 'sg_off_tee')!.value).toBe(2.33)
    // Each 9's own SG doubled onto the 18-hole scale, oldest first.
    expect(s.trend.map((t) => t.sg)).toEqual([3, 4, 1, 2])
    expect(nineHoleAverageLine(s.nine!)).toBe('9-hole average 45.0 · 2 rounds')
    expect(nineHoleAverageLine({ avgScore: 44, rounds: 1 })).toBe('9-hole average 44.0 · 1 round')
  })

  it('putts per round: a 9 on the 18-hole scale; a short round as played', () => {
    const putts = (r: (typeof rounds)[number], total_putts: number) => ({ ...r, total_putts })
    // 34 over 18, 16 over 9 (32 per 18): 33, not 25.
    expect(shortGameStats([putts(rounds[1]!, 34), putts(rounds[0]!, 16)] as unknown as DetailedRound[]).puttsPerRound).toBe(33)
    const short = { ...round('s', '2026-12-01', 12, 3, 0), total_putts: 6 }
    expect(shortGameStats([short] as unknown as DetailedRound[]).puttsPerRound).toBe(6)
  })

  it('Rounds: chart and best are 18s; the month carries both averages', () => {
    expect(scoreTrend(rounds)?.points.map((p) => p.id)).toEqual(['b', 'a'])
    expect(roundsByMonth(rounds)[0]).toMatchObject({ count: 4, average: 90, nineAverage: 45 })
    expect(bestRound(rounds)).toMatchObject({ id: 'a', score: 88, of: 2 })
    expect(bestRound(rounds, 20, 9)).toMatchObject({ id: 'n2', score: 44, of: 2, isNewest: true })
  })

  it('Insights: scoring per length, SG per 18 holes, trend on the 18 scale', () => {
    expect(scoringStats(detailed)).toMatchObject({ avgScore: 90, bestRound: 88, worstRound: 92, nine: { avgScore: 45, bestRound: 44, rounds: 2 } })
    expect(sgAverages(detailed).offTee).toBeCloseTo(7 / 3)
    expect(sgBreakdown(rounds).breakdown[0]!.value).toBe(2.33)
    expect(sgTrend(detailed).map((p) => p.offTee)).toEqual([3, 4, 1, 2])
  })

  it("each length's best carries its date and course (the Best round tile with a 9 newest)", () => {
    const stats = computeDetailedStats(detailed, 15)
    expect(stats.scoring.bestRound).toBe(88)
    expect(stats.best).toMatchObject({ id: 'a', score: 88, playedAt: '2026-12-10', course: 'Course a' })
    expect(stats.bestNine).toMatchObject({ id: 'n2', score: 44, playedAt: '2026-12-18', course: 'Course n2' })
  })
})

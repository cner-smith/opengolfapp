import { describe, expect, it } from 'vitest'
import {
  approachByDistance,
  ballStrikingStats,
  computeDetailedStats,
  getProximityYards,
  scoringDistribution,
  scoringStats,
  sgAverages,
  sgStandouts,
  sgTrend,
  shortGameStats,
  sparkPoints,
  statSparklines,
  type DetailedHoleScore,
  type DetailedRound,
} from '../stats'
import { getExpectedStrokes } from '../sg-calculator'
import { combinedPuttResult } from '../types'
import type { Database } from '@oga/supabase'

type RoundRow = Database['public']['Tables']['rounds']['Row']
type HoleRow = Database['public']['Tables']['holes']['Row']
type HoleScoreRow = Database['public']['Tables']['hole_scores']['Row']
type ShotRow = Database['public']['Tables']['shots']['Row']

// Defaults that satisfy the DB row contracts; tests override only the
// fields they care about.
function row<T>(overrides: Partial<T>): T {
  return overrides as T
}

function makeHole(overrides: Partial<HoleRow>): HoleRow {
  return row<HoleRow>({
    id: overrides.id ?? `h-${overrides.number ?? 1}`,
    course_id: overrides.course_id ?? 'course',
    number: overrides.number ?? 1,
    par: overrides.par ?? 4,
    yards: overrides.yards ?? 380,
    stroke_index: overrides.stroke_index ?? 1,
    tee_lat: overrides.tee_lat ?? null,
    tee_lng: overrides.tee_lng ?? null,
    pin_lat: overrides.pin_lat ?? null,
    pin_lng: overrides.pin_lng ?? null,
    ...overrides,
  })
}

function makeShot(overrides: Partial<ShotRow>): ShotRow {
  return row<ShotRow>({
    id: overrides.id ?? `s-${overrides.shot_number ?? 1}`,
    hole_score_id: overrides.hole_score_id ?? 'hs',
    user_id: overrides.user_id ?? 'u',
    shot_number: overrides.shot_number ?? 1,
    start_lat: overrides.start_lat ?? null,
    start_lng: overrides.start_lng ?? null,
    end_lat: overrides.end_lat ?? null,
    end_lng: overrides.end_lng ?? null,
    aim_lat: overrides.aim_lat ?? null,
    aim_lng: overrides.aim_lng ?? null,
    distance_to_target: overrides.distance_to_target ?? null,
    club: overrides.club ?? null,
    lie_type: overrides.lie_type ?? null,
    lie_slope: overrides.lie_slope ?? null,
    lie_slope_forward: overrides.lie_slope_forward ?? null,
    lie_slope_side: overrides.lie_slope_side ?? null,
    shot_result: overrides.shot_result ?? null,
    penalty: overrides.penalty ?? false,
    ob: overrides.ob ?? false,
    aim_offset_yards: overrides.aim_offset_yards ?? null,
    break_direction: overrides.break_direction ?? null,
    putt_result: overrides.putt_result ?? null,
    putt_distance_result: overrides.putt_distance_result ?? null,
    putt_direction_result: overrides.putt_direction_result ?? null,
    putt_distance_ft: overrides.putt_distance_ft ?? null,
    putt_slope_pct: overrides.putt_slope_pct ?? null,
    green_speed: overrides.green_speed ?? null,
    notes: overrides.notes ?? null,
    created_at: overrides.created_at ?? '2026-01-01T00:00:00Z',
  })
}

function makeHoleScore(overrides: Partial<DetailedHoleScore>): DetailedHoleScore {
  return row<DetailedHoleScore>({
    id: overrides.id ?? 'hs',
    round_id: overrides.round_id ?? 'r',
    hole_id: overrides.hole_id ?? 'h-1',
    score: overrides.score ?? 4,
    putts: overrides.putts ?? null,
    fairway_hit: overrides.fairway_hit ?? null,
    gir: overrides.gir ?? null,
    pin_lat: overrides.pin_lat ?? null,
    pin_lng: overrides.pin_lng ?? null,
    sg_off_tee: overrides.sg_off_tee ?? null,
    sg_approach: overrides.sg_approach ?? null,
    sg_around_green: overrides.sg_around_green ?? null,
    sg_putting: overrides.sg_putting ?? null,
    finished_at: overrides.finished_at ?? null,
    holes: overrides.holes ?? null,
    shots: overrides.shots ?? null,
  })
}

function makeRound(overrides: Partial<DetailedRound>): DetailedRound {
  return row<DetailedRound>({
    id: overrides.id ?? 'r',
    user_id: overrides.user_id ?? 'u',
    course_id: overrides.course_id ?? 'course',
    played_at: overrides.played_at ?? '2026-01-01',
    tee_color: overrides.tee_color ?? null,
    total_score: overrides.total_score ?? null,
    total_putts: overrides.total_putts ?? null,
    fairways_hit: overrides.fairways_hit ?? null,
    fairways_total: overrides.fairways_total ?? null,
    gir: overrides.gir ?? null,
    sg_off_tee: overrides.sg_off_tee ?? null,
    sg_approach: overrides.sg_approach ?? null,
    sg_around_green: overrides.sg_around_green ?? null,
    sg_putting: overrides.sg_putting ?? null,
    sg_total: overrides.sg_total ?? null,
    notes: overrides.notes ?? null,
    hole_count: overrides.hole_count ?? null,
    hole_scores: overrides.hole_scores ?? null,
    // Ended by default: an un-ended round only counts its finished holes.
    completed_at: overrides.completed_at !== undefined ? overrides.completed_at : '2026-01-01T12:00:00Z',
  })
}

describe('computeDetailedStats — empty input', () => {
  it('returns null aggregates instead of NaN or throwing', () => {
    const stats = computeDetailedStats([], 15)
    expect(stats.rounds).toBe(0)
    expect(stats.holesPlayed).toBe(0)
    expect(stats.sg.offTee).toBeNull()
    expect(stats.sg.approach).toBeNull()
    expect(stats.sg.aroundGreen).toBeNull()
    expect(stats.sg.putting).toBeNull()
  })

  it('lists are empty, scoring counts are zero', () => {
    const stats = computeDetailedStats([], 15)
    expect(stats.sgTrend).toEqual([])
    expect(stats.missTendency).toEqual([])
    expect(stats.costlyLies).toEqual([])
    expect(stats.clubAccuracy).toEqual([])
    expect(stats.scoring.avgScore).toBeNull()
    expect(stats.scoring.bestRound).toBeNull()
    expect(stats.scoringDistribution.total).toBe(0)
  })

})

describe('sgTrend', () => {
  it('skips rounds that have no recorded sg_total', () => {
    const round = makeRound({
      played_at: '2026-01-15',
      hole_scores: [],
      sg_total: null,
    })
    const stats = computeDetailedStats([round], 15)
    expect(stats.sgTrend).toHaveLength(0)
  })

  it('reverses chronological order (oldest → newest) for charting', () => {
    // sgTrend is consumed by line charts that read left-to-right as
    // oldest → newest. The impl reverses the input array and filters
    // null sg_total. Pin the order so a chart regression surfaces.
    const rounds = [
      makeRound({ id: 'r3', played_at: '2026-03-01', sg_total: 0.3, hole_scores: [] }),
      makeRound({ id: 'r2', played_at: '2026-02-01', sg_total: 0.2, hole_scores: [] }),
      makeRound({ id: 'r1', played_at: '2026-01-01', sg_total: 0.1, hole_scores: [] }),
    ]
    const stats = computeDetailedStats(rounds, 15)
    expect(stats.sgTrend.map((p) => p.date)).toEqual([
      '2026-01-01',
      '2026-02-01',
      '2026-03-01',
    ])
  })

  // Owner ruling Q3 (2026-11-09): a round with no value in a category is a
  // gap for that category (null), never a 0. A round with no SG at all
  // (sg_total null) is not a point.
  it('a missing category is a gap (null), never 0', () => {
    const rounds = [
      makeRound({ id: 'r3', played_at: '2026-03-01', sg_total: -1, sg_off_tee: 0.5, sg_approach: -1.2, sg_around_green: null, sg_putting: -0.3, hole_scores: [] }),
      makeRound({ id: 'r2', played_at: '2026-02-01', sg_total: null, hole_scores: [] }),
      makeRound({ id: 'r1', played_at: '2026-01-01', sg_total: 0.4, sg_off_tee: 0.1, sg_approach: null, sg_around_green: 0.2, sg_putting: 0.1, hole_scores: [] }),
    ]
    expect(sgTrend(rounds)).toEqual([
      { date: '2026-01-01', offTee: 0.1, approach: null, aroundGreen: 0.2, putting: 0.1 },
      { date: '2026-03-01', offTee: 0.5, approach: -1.2, aroundGreen: null, putting: -0.3 },
    ])
  })

  it('a stored 0 stays a 0 (it is a value, not a gap)', () => {
    const r = makeRound({ played_at: '2026-01-01', sg_total: 0, sg_off_tee: 0, sg_approach: 0, sg_around_green: 0, sg_putting: 0, hole_scores: [] })
    expect(sgTrend([r])).toEqual([{ date: '2026-01-01', offTee: 0, approach: 0, aroundGreen: 0, putting: 0 }])
  })
})

describe('computeDetailedStats — sgAverages', () => {
  it('averages over rounds that have non-null SG values', () => {
    const rounds: DetailedRound[] = [
      makeRound({ id: 'r1', sg_off_tee: 1.0, sg_approach: -0.5, hole_scores: [] }),
      makeRound({ id: 'r2', sg_off_tee: 0.5, sg_approach: -1.5, hole_scores: [] }),
    ]
    const stats = computeDetailedStats(rounds, 15)
    expect(stats.sg.offTee).toBeCloseTo(0.75, 6)
    expect(stats.sg.approach).toBeCloseTo(-1.0, 6)
  })

  it('handles a mix of null + populated SG values per category', () => {
    const rounds: DetailedRound[] = [
      makeRound({ id: 'r1', sg_putting: 0.5, hole_scores: [] }),
      makeRound({ id: 'r2', sg_putting: null, hole_scores: [] }),
    ]
    const stats = computeDetailedStats(rounds, 15)
    expect(stats.sg.putting).toBe(0.5)
  })
})

describe('scoringStats', () => {
  it('avgScore averages totalScore across rounds', () => {
    const rounds: DetailedRound[] = [
      makeRound({ id: 'r1', total_score: 80, hole_scores: [] }),
      makeRound({ id: 'r2', total_score: 90, hole_scores: [] }),
    ]
    expect(scoringStats(rounds).avgScore).toBe(85)
  })

  it('best/worst track the extremes', () => {
    const rounds: DetailedRound[] = [
      makeRound({ id: 'r1', total_score: 92, hole_scores: [] }),
      makeRound({ id: 'r2', total_score: 78, hole_scores: [] }),
      makeRound({ id: 'r3', total_score: 85, hole_scores: [] }),
    ]
    const s = scoringStats(rounds)
    expect(s.bestRound).toBe(78)
    expect(s.worstRound).toBe(92)
  })

  it('separates par-3 / par-4 / par-5 averages', () => {
    const par3 = makeHole({ id: 'h-3', number: 3, par: 3 })
    const par5 = makeHole({ id: 'h-5', number: 5, par: 5 })
    const round: DetailedRound = makeRound({
      hole_scores: [
        makeHoleScore({ id: 'hs1', score: 4, hole_id: 'h-3', holes: par3 }),
        makeHoleScore({ id: 'hs2', score: 6, hole_id: 'h-5', holes: par5 }),
      ],
    })
    const s = scoringStats([round])
    expect(s.avgPar3).toBe(4)
    expect(s.avgPar5).toBe(6)
    expect(s.avgPar4).toBeNull()
  })

  it('front 9 / back 9 split by hole number', () => {
    const round: DetailedRound = makeRound({
      hole_scores: [
        makeHoleScore({ id: 'hs1', score: 4, holes: makeHole({ id: 'h1', number: 1, par: 4 }) }),
        makeHoleScore({ id: 'hs2', score: 5, holes: makeHole({ id: 'h2', number: 9, par: 4 }) }),
        makeHoleScore({ id: 'hs3', score: 6, holes: makeHole({ id: 'h3', number: 10, par: 4 }) }),
        makeHoleScore({ id: 'hs4', score: 7, holes: makeHole({ id: 'h4', number: 18, par: 4 }) }),
      ],
    })
    const s = scoringStats([round])
    expect(s.front9Avg).toBe(4.5)
    expect(s.back9Avg).toBe(6.5)
  })
})

describe('scoringDistribution', () => {
  it('classifies score - par into the right bucket', () => {
    const round: DetailedRound = makeRound({
      hole_scores: [
        // Eagle (par 5 in 3)
        makeHoleScore({ id: 'hs1', score: 3, holes: makeHole({ id: 'h1', number: 1, par: 5 }) }),
        // Birdie
        makeHoleScore({ id: 'hs2', score: 3, holes: makeHole({ id: 'h2', number: 2, par: 4 }) }),
        // Par
        makeHoleScore({ id: 'hs3', score: 4, holes: makeHole({ id: 'h3', number: 3, par: 4 }) }),
        // Bogey
        makeHoleScore({ id: 'hs4', score: 5, holes: makeHole({ id: 'h4', number: 4, par: 4 }) }),
        // Double
        makeHoleScore({ id: 'hs5', score: 6, holes: makeHole({ id: 'h5', number: 5, par: 4 }) }),
        // Triple+
        makeHoleScore({ id: 'hs6', score: 8, holes: makeHole({ id: 'h6', number: 6, par: 4 }) }),
      ],
    })
    const dist = scoringDistribution([round])
    const counts = Object.fromEntries(dist.slices.map((s) => [s.key, s.count]))
    expect(counts.eagleOrBetter).toBe(1)
    expect(counts.birdie).toBe(1)
    expect(counts.par).toBe(1)
    expect(counts.bogey).toBe(1)
    expect(counts.double).toBe(1)
    expect(counts.triplePlus).toBe(1)
    expect(dist.total).toBe(6)
  })

  it('percentages sum to 100% (within rounding)', () => {
    const round: DetailedRound = makeRound({
      hole_scores: [
        makeHoleScore({ id: 'hs1', score: 4, holes: makeHole({ id: 'h1', number: 1, par: 4 }) }),
        makeHoleScore({ id: 'hs2', score: 5, holes: makeHole({ id: 'h2', number: 2, par: 4 }) }),
      ],
    })
    const dist = scoringDistribution([round])
    const total = dist.slices.reduce((sum, s) => sum + s.pct, 0)
    expect(total).toBeCloseTo(100, 6)
  })
})

// Score 0 is the "not played" sentinel: mobile creates every hole_scores row
// at round start with score 0, and the past-round logger writes total_score 0
// until a score is entered (#910).
describe('unplayed holes and unscored rounds', () => {
  // 6 played par 4s in 5 + 12 untouched rows.
  const partial: DetailedRound = makeRound({
    id: 'partial',
    total_score: 30,
    hole_scores: Array.from({ length: 18 }, (_, i) =>
      makeHoleScore({
        id: `hs${i + 1}`,
        score: i < 6 ? 5 : 0,
        putts: i < 6 ? 2 : null,
        holes: makeHole({ id: `h${i + 1}`, number: i + 1, par: 4 }),
        shots: [],
      }),
    ),
  })

  it('scoringDistribution ignores unplayed holes', () => {
    const dist = scoringDistribution([partial])
    const counts = Object.fromEntries(dist.slices.map((s) => [s.key, s.count]))
    expect(counts.eagleOrBetter).toBe(0)
    expect(counts.bogey).toBe(6)
    expect(dist.total).toBe(6)
  })

  it('scoringStats per-hole averages ignore unplayed holes', () => {
    const s = scoringStats([partial])
    expect(s.avgPar4).toBe(5)
    expect(s.front9Avg).toBe(5)
    expect(s.back9Avg).toBeNull()
  })

  it('scoringStats ignores total_score 0 rounds', () => {
    const unscored = makeRound({ id: 'unscored', total_score: 0, hole_scores: [] })
    const scored = makeRound({ id: 'scored', total_score: 84, hole_scores: [] })
    const s = scoringStats([unscored, scored])
    expect(s.bestRound).toBe(84)
    expect(s.avgScore).toBe(84)
  })

  it('a partial round stays out of avg / best / SG, but its holes still count', () => {
    const full = makeRound({
      id: 'full',
      total_score: 90,
      sg_total: -2,
      sg_putting: -1,
      played_at: '2026-01-01',
      hole_scores: Array.from({ length: 18 }, (_, i) =>
        makeHoleScore({ id: `f${i}`, score: 5, holes: makeHole({ id: `f${i}`, number: i + 1, par: 4 }), shots: [] }),
      ),
    })
    const withSg = { ...partial, sg_total: 3, sg_putting: 2, played_at: '2026-01-02' }
    const s = scoringStats([full, withSg])
    expect(s.bestRound).toBe(90)
    expect(s.avgScore).toBe(90)
    expect(sgAverages([full, withSg]).putting).toBe(-1)
    expect(sgTrend([full, withSg]).map((p) => p.date)).toEqual(['2026-01-01'])
    expect(scoringDistribution([full, withSg]).total).toBe(24)
    expect(computeDetailedStats([full, withSg], 12).holesPlayed).toBe(24)
  })

  it('a 6-hole round played through is whole: it feeds SG per round (#727)', () => {
    const six = makeRound({
      id: 'six',
      hole_count: 6,
      total_score: 30,
      sg_putting: 2,
      hole_scores: Array.from({ length: 6 }, (_, i) =>
        makeHoleScore({ id: `s${i}`, score: 5, holes: makeHole({ id: `s${i}`, number: i + 1, par: 4 }), shots: [] }),
      ),
    })
    expect(sgAverages([six]).putting).toBe(2)
  })

  it('shortGameStats 3-putt rate counts played holes only', () => {
    const round = makeRound({
      hole_scores: [
        makeHoleScore({ id: 'a', score: 5, putts: 3, holes: makeHole({ id: 'a', number: 1 }), shots: [] }),
        makeHoleScore({ id: 'b', score: 0, putts: null, holes: makeHole({ id: 'b', number: 2 }), shots: [] }),
      ],
    })
    expect(shortGameStats([round]).threePuttPct).toBe(100)
  })
})

describe('shortGameStats — putts and 3-putts', () => {
  const round: DetailedRound = makeRound({
    total_putts: 35,
    hole_scores: [
      makeHoleScore({
        id: 'hs1',
        score: 4,
        gir: true,
        putts: 2,
        holes: makeHole({ id: 'h1', number: 1, par: 4 }),
        shots: [],
      }),
      makeHoleScore({
        id: 'hs2',
        score: 6,
        gir: true,
        putts: 3,
        holes: makeHole({ id: 'h2', number: 2, par: 4 }),
        shots: [],
      }),
      makeHoleScore({
        id: 'hs3',
        score: 5,
        gir: false,
        putts: 2,
        holes: makeHole({ id: 'h3', number: 3, par: 4 }),
        shots: [],
      }),
    ],
  })

  it('puttsPerRound averages totals over rounds', () => {
    expect(shortGameStats([round]).puttsPerRound).toBe(35)
  })

  it('3-putt percentage counts only holes with ≥3 putts', () => {
    // 1 of 3 holes had 3+ putts → ~33%
    expect(shortGameStats([round]).threePuttPct).toBeCloseTo(100 / 3, 4)
  })

  it('puttsPerGir counts putts only on GIR holes', () => {
    // GIR holes had 2 + 3 = 5 putts over 2 holes → 2.5
    expect(shortGameStats([round]).puttsPerGir).toBe(2.5)
  })

  it('upAndDownPct = 0% when no missed-GIR hole salvaged par', () => {
    // 1 missed-GIR hole, score=5 (par 4) → not up-and-down → 0%
    expect(shortGameStats([round]).upAndDownPct).toBe(0)
  })

  it('upAndDownPct = 100% when every missed-GIR hole was par or better', () => {
    const r: DetailedRound = makeRound({
      hole_scores: [
        // missed GIR, made par → up & down
        makeHoleScore({
          id: 'hs1',
          score: 4,
          gir: false,
          putts: 1,
          holes: makeHole({ id: 'h1', number: 1, par: 4 }),
          shots: [],
        }),
      ],
    })
    expect(shortGameStats([r]).upAndDownPct).toBe(100)
  })

  it('scramblingPct counts holes with around-green shots that finished par-or-better', () => {
    // Two holes had a fringe lie; one was saved (par), one was not.
    const r: DetailedRound = makeRound({
      hole_scores: [
        makeHoleScore({
          id: 'hs1',
          score: 4,
          gir: false,
          holes: makeHole({ id: 'h1', number: 1, par: 4 }),
          shots: [makeShot({ shot_number: 3, lie_type: 'fringe' })],
        }),
        makeHoleScore({
          id: 'hs2',
          score: 6,
          gir: false,
          holes: makeHole({ id: 'h2', number: 2, par: 4 }),
          shots: [makeShot({ shot_number: 3, lie_type: 'rough' })],
        }),
      ],
    })
    expect(shortGameStats([r]).scramblingPct).toBe(50)
  })

  it('sandSavePct measures par-or-better recovery from sand lies', () => {
    const r: DetailedRound = makeRound({
      hole_scores: [
        makeHoleScore({
          id: 'hs1',
          score: 4,
          holes: makeHole({ id: 'h1', number: 1, par: 4 }),
          shots: [makeShot({ shot_number: 2, lie_type: 'sand' })],
        }),
      ],
    })
    expect(shortGameStats([r]).sandSavePct).toBe(100)
  })
})

describe('getProximityYards', () => {
  // OKC area; pin at one lat, ball end ~50 yd north.
  const PIN_LAT = 35.4676
  const PIN_LNG = -97.5164
  const NORTH_50YD = 35.4676 + 0.000411 // ~50 yd north

  it('measures distance to the per-round pin override when set', () => {
    const hs = { pin_lat: PIN_LAT, pin_lng: PIN_LNG }
    const hole = { pin_lat: null, pin_lng: null }
    const d = getProximityYards(NORTH_50YD, PIN_LNG, hs, hole)
    expect(d).not.toBeNull()
    expect(d!).toBeGreaterThan(45)
    expect(d!).toBeLessThan(55)
  })

  it('falls back to hole pin when round override is missing', () => {
    const hs = { pin_lat: null, pin_lng: null }
    const hole = { pin_lat: PIN_LAT, pin_lng: PIN_LNG }
    expect(getProximityYards(NORTH_50YD, PIN_LNG, hs, hole)).not.toBeNull()
  })

  it('returns null when both round and hole pins are missing', () => {
    const hs = { pin_lat: null, pin_lng: null }
    const hole = { pin_lat: null, pin_lng: null }
    expect(getProximityYards(NORTH_50YD, PIN_LNG, hs, hole)).toBeNull()
  })

  it('round override wins over hole default', () => {
    // hs pin in OKC, hole pin in Tulsa — should measure to OKC.
    const hs = { pin_lat: PIN_LAT, pin_lng: PIN_LNG }
    const hole = { pin_lat: 36.154, pin_lng: -95.9928 }
    const d = getProximityYards(NORTH_50YD, PIN_LNG, hs, hole)
    expect(d).toBeLessThan(100) // OKC, not 170k yd to Tulsa
  })
})

describe('combinedPuttResult', () => {
  // Has been broken twice — exhaustively cover every combo to lock in
  // the priority order: made > distance > direction.
  it('made → "made" regardless of axis values', () => {
    expect(combinedPuttResult({ made: true })).toBe('made')
    expect(combinedPuttResult({ made: true, distance: 'short' })).toBe('made')
    expect(combinedPuttResult({ made: true, direction: 'left' })).toBe('made')
    expect(combinedPuttResult({ made: true, distance: 'long', direction: 'right' })).toBe('made')
  })

  it('not-made + distance → distance value wins', () => {
    expect(combinedPuttResult({ made: false, distance: 'short' })).toBe('short')
    expect(combinedPuttResult({ distance: 'long' })).toBe('long')
    // Even with direction also set, distance takes priority.
    expect(combinedPuttResult({ distance: 'short', direction: 'left' })).toBe('short')
    expect(combinedPuttResult({ distance: 'long', direction: 'right' })).toBe('long')
  })

  it('not-made + direction-only → missed_<direction>', () => {
    expect(combinedPuttResult({ direction: 'left' })).toBe('missed_left')
    expect(combinedPuttResult({ direction: 'right' })).toBe('missed_right')
  })

  it('all-null inputs return null', () => {
    expect(combinedPuttResult({})).toBeNull()
    expect(combinedPuttResult({ made: false })).toBeNull()
    expect(combinedPuttResult({ made: false, distance: null, direction: null })).toBeNull()
  })
})

describe('sgStandouts', () => {
  it('returns nulls when no category has data', () => {
    expect(
      sgStandouts({ offTee: null, approach: null, aroundGreen: null, putting: null }),
    ).toEqual({ weakest: null, strongest: null })
  })

  it('picks the lowest as weakest and highest as strongest', () => {
    const s = sgStandouts({ offTee: 0.4, approach: -0.8, aroundGreen: 0.1, putting: -0.2 })
    expect(s.weakest).toEqual({ key: 'approach', value: -0.8 })
    expect(s.strongest).toEqual({ key: 'offTee', value: 0.4 })
  })

  it('ignores null categories when ranking', () => {
    const s = sgStandouts({ offTee: null, approach: -0.3, aroundGreen: null, putting: 0.5 })
    expect(s.weakest).toEqual({ key: 'approach', value: -0.3 })
    expect(s.strongest).toEqual({ key: 'putting', value: 0.5 })
  })

  it('weakest and strongest are the same entry when only one category has data', () => {
    const s = sgStandouts({ offTee: null, approach: 0.2, aroundGreen: null, putting: null })
    expect(s.weakest).toEqual({ key: 'approach', value: 0.2 })
    expect(s.strongest).toEqual({ key: 'approach', value: 0.2 })
  })

  it('all-positive: weakest is the smallest gain, not necessarily a loss', () => {
    const s = sgStandouts({ offTee: 0.1, approach: 0.6, aroundGreen: 0.3, putting: 0.9 })
    expect(s.weakest).toEqual({ key: 'offTee', value: 0.1 })
    expect(s.strongest).toEqual({ key: 'putting', value: 0.9 })
  })
})

describe('clubAccuracy — putter exclusion', () => {
  // A putter with full start/aim/end coords would otherwise bucket into club
  // accuracy with a meaningless yards dispersion. Build 3 such putts + 3 real
  // 7i shots (the n >= 3 floor) and assert only the iron survives.
  function coordShot(overrides: Partial<ShotRow>): ShotRow {
    return makeShot({
      start_lat: 35.0,
      start_lng: -97.5,
      aim_lat: 35.001,
      aim_lng: -97.5,
      end_lat: 35.001,
      end_lng: -97.4999,
      ...overrides,
    })
  }
  const round = makeRound({
    hole_scores: [
      makeHoleScore({
        holes: makeHole({ id: 'h1', number: 1, par: 4 }),
        shots: [
          coordShot({ shot_number: 1, club: '7i', lie_type: 'fairway' }),
          coordShot({ shot_number: 2, club: '7i', lie_type: 'fairway' }),
          coordShot({ shot_number: 3, club: '7i', lie_type: 'fairway' }),
          coordShot({ shot_number: 4, club: 'putter', lie_type: 'green' }),
          coordShot({ shot_number: 5, club: 'putter', lie_type: 'green' }),
          coordShot({ shot_number: 6, club: 'putter', lie_type: 'green' }),
        ],
      }),
    ],
  })

  it('omits the putter and keeps full-swing clubs', () => {
    const entries = computeDetailedStats([round], 15).clubAccuracy
    const clubs = entries.map((e) => e.club)
    expect(clubs).toContain('7i')
    expect(clubs).not.toContain('putter')
  })
})

describe('a live round still being played (2.0 bug hunt #1)', () => {
  const par4 = makeHole({ par: 4, number: 13 })
  // Sam's DEV round 9229b707: hole 13 has a running score of 2 after two
  // shots, the second a 112 yd approach, and the round is not ended.
  const inProgress = (finished_at: string | null, completed_at: string | null = null) =>
    makeRound({
      completed_at,
      total_score: null,
      hole_scores: [
        makeHoleScore({
          score: 2,
          finished_at,
          holes: par4,
          shots: [
            makeShot({ shot_number: 1, lie_type: 'tee', distance_to_target: 380 }),
            makeShot({ shot_number: 2, lie_type: 'fairway', distance_to_target: 112 }),
          ],
        }),
      ],
    })
  const band100 = (r: DetailedRound) => approachByDistance([r], 15).find((b) => b.key === 'b100_150')!

  it('skips a hole the player has not finished: no fake eagle, no approach "holed" from 112 yd', () => {
    expect(scoringDistribution([inProgress(null)]).total).toBe(0)
    expect(scoringStats([inProgress(null)]).avgPar4).toBeNull()
    expect(band100(inProgress(null)).shots).toBe(0)
    expect(computeDetailedStats([inProgress(null)], 15).holesPlayed).toBe(0)
  })

  it('counts the hole once the end-of-hole review finished it', () => {
    const r = inProgress('2026-12-03T14:00:00Z')
    expect(scoringDistribution([r]).slices.find((s) => s.key === 'eagleOrBetter')!.count).toBe(1)
    expect(band100(r).shots).toBe(1)
  })

  it('counts every scored hole once the round has ended', () => {
    expect(scoringDistribution([inProgress(null, '2026-12-03T15:00:00Z')]).total).toBe(1)
  })
})

describe('approachByDistance', () => {
  it('books an approach under 50 yd in a 30–50 yd band, so the bands add up', () => {
    // Par 4: drive, 40 yd approach to 10 ft, putt holed. 40 yd sits below the
    // approach table's first key: APPROACH[15][50] = 3.1. SG = 3.1 − PUTT[15][10] 1.65 − 1 = 0.45.
    const hole = makeHole({ par: 4, number: 1 })
    const result = approachByDistance(
      [
        makeRound({
          hole_scores: [
            makeHoleScore({
              holes: hole,
              shots: [
                makeShot({ shot_number: 1, lie_type: 'tee', distance_to_target: 380 }),
                makeShot({ shot_number: 2, lie_type: 'fairway', distance_to_target: 40 }),
                makeShot({ shot_number: 3, lie_type: 'green', putt_distance_ft: 10, putt_result: 'made' }),
              ],
            }),
          ],
        }),
      ],
      15,
    )
    const band = result.find((b) => b.key === 'b30_50')!
    expect([band.minYards, band.maxYards]).toEqual([30, 50])
    expect(band.shots).toBe(1)
    expect(band.avgSg).toBeCloseTo(0.45, 5)
  })

  const HCP = 15
  const hole = makeHole({ par: 4, number: 1 })
  const band150 = (result: ReturnType<typeof approachByDistance>) =>
    result.find((b) => b.minYards <= 150 && 150 < b.maxYards)!

  function roundWithShots(shots: ReturnType<typeof makeShot>[]): DetailedRound {
    return makeRound({
      hole_scores: [makeHoleScore({ holes: hole, shots })],
    })
  }

  // The Stats chart must book the same per-shot SG as the round engine (#1094).
  it('scores a re-tee after an OB as a tee shot, not a 200+ yd approach', () => {
    // Hole: OB drive, re-tee from the same spot (inferred lie rough), 150 yd holed.
    // Only the 150-yd shot is an approach: holed from 150 → APPROACH[15][150] − 1 = 2.95.
    const result = approachByDistance(
      [
        roundWithShots([
          makeShot({ shot_number: 1, lie_type: 'tee', distance_to_target: 400, ob: true }),
          makeShot({ shot_number: 2, lie_type: 'rough', distance_to_target: 400 }),
          makeShot({ shot_number: 3, lie_type: 'fairway', distance_to_target: 150 }),
        ]),
      ],
      HCP,
    )
    expect(result.find((b) => b.key === 'b200_plus')!.shots).toBe(0)
    expect(band150(result).shots).toBe(1)
    expect(band150(result).avgSg).toBeCloseTo(2.95, 5)
  })

  it('credits an approach OB with the drop it was played on from', () => {
    // 150 yd OB, casual drop at 20 yd: 3.95 − AROUND[15][20] 2.97 − 1 − 1 (penalty) = −1.02
    const result = approachByDistance(
      [
        roundWithShots([
          makeShot({ shot_number: 1, lie_type: 'tee', distance_to_target: 400 }),
          makeShot({ shot_number: 2, lie_type: 'fairway', distance_to_target: 150, ob: true }),
          makeShot({ shot_number: 3, lie_type: 'rough', distance_to_target: 20 }),
          makeShot({ shot_number: 4, lie_type: 'green', putt_distance_ft: 3, putt_result: 'made' }),
        ]),
      ],
      HCP,
    )
    expect(band150(result).shots).toBe(1)
    expect(band150(result).avgSg).toBeCloseTo(-1.02, 5)
  })

  it('SKIPS a shot whose next shot has no derivable position (was booked as holed, #668)', () => {
    // 150-yd approach followed by a rough shot with NO distance data: the
    // approach's end position is unknown — it must not score at all.
    const rounds = [
      roundWithShots([
        makeShot({ shot_number: 1, lie_type: 'tee', distance_to_target: 380 }),
        makeShot({ shot_number: 2, lie_type: 'fairway', distance_to_target: 150 }),
        makeShot({ shot_number: 3, lie_type: 'rough', distance_to_target: null }),
      ]),
    ]
    const band = band150(approachByDistance(rounds, HCP))
    expect(band.shots).toBe(0)
    expect(band.avgSg).toBeNull()
  })

  it('books a genuine hole-out (last shot of the hole) against expected strokes', () => {
    const rounds = [
      roundWithShots([
        makeShot({ shot_number: 1, lie_type: 'tee', distance_to_target: 380 }),
        makeShot({ shot_number: 2, lie_type: 'fairway', distance_to_target: 150 }),
      ]),
    ]
    const band = band150(approachByDistance(rounds, HCP))
    const start = getExpectedStrokes('approach', 150, undefined, HCP)!
    expect(band.shots).toBe(1)
    // Holed from 150: SG = E(start) − 0 − 1.
    expect(band.avgSg).toBeCloseTo(start - 1, 5)
  })

  it('scores against the next shot when its expected strokes are derivable', () => {
    const rounds = [
      roundWithShots([
        makeShot({ shot_number: 1, lie_type: 'tee', distance_to_target: 380 }),
        makeShot({ shot_number: 2, lie_type: 'fairway', distance_to_target: 150 }),
        makeShot({
          shot_number: 3,
          lie_type: 'green',
          putt_distance_ft: 20,
        }),
      ]),
    ]
    const band = band150(approachByDistance(rounds, HCP))
    const start = getExpectedStrokes('approach', 150, undefined, HCP)!
    const end = getExpectedStrokes('putting', undefined, 20, HCP)!
    expect(band.shots).toBe(1)
    expect(band.avgSg).toBeCloseTo(start - end - 1, 5)
  })

  // OB is stroke-and-distance: endExpected = startExpected, so the terms
  // cancel and penaltyAdjust supplies the second stroke — exactly −2,
  // independent of the baseline tables, matching calculateRoundSG (#839).
  it('books an OB approach with NO logged recovery at exactly −2', () => {
    const rounds = [
      roundWithShots([
        makeShot({ shot_number: 1, lie_type: 'tee', distance_to_target: 380 }),
        makeShot({
          shot_number: 2,
          lie_type: 'fairway',
          distance_to_target: 150,
          ob: true,
        }),
      ]),
    ]
    const band = band150(approachByDistance(rounds, HCP))
    expect(band.shots).toBe(1)
    expect(band.avgSg).toBeCloseTo(-2, 5)
  })

  it('books an OB approach at −2 even when the next row has no position', () => {
    const rounds = [
      roundWithShots([
        makeShot({ shot_number: 1, lie_type: 'tee', distance_to_target: 380 }),
        makeShot({
          shot_number: 2,
          lie_type: 'fairway',
          distance_to_target: 150,
          ob: true,
        }),
        makeShot({ shot_number: 3, lie_type: 'fairway', distance_to_target: null }),
      ]),
    ]
    const band = band150(approachByDistance(rounds, HCP))
    expect(band.shots).toBe(1)
    expect(band.avgSg).toBeCloseTo(-2, 5)
  })
})

describe('ballStrikingStats — girPct', () => {
  it('denominates on holes where GIR is known, not every hole row (#668)', () => {
    const tracked = makeRound({
      id: 'r-tracked',
      hole_scores: [
        makeHoleScore({ id: 'hs1', gir: true }),
        makeHoleScore({ id: 'hs2', gir: true }),
        makeHoleScore({ id: 'hs3', gir: false }),
        makeHoleScore({ id: 'hs4', gir: false }),
      ],
    })
    // Scorecard-only round: 3 holes, gir unknown everywhere — must not
    // dilute the percentage as misses.
    const scorecardOnly = makeRound({
      id: 'r-card',
      hole_scores: [
        makeHoleScore({ id: 'hs5', gir: null }),
        makeHoleScore({ id: 'hs6', gir: null }),
        makeHoleScore({ id: 'hs7', gir: null }),
      ],
    })
    expect(ballStrikingStats([tracked, scorecardOnly]).girPct).toBe(50)
  })

  it('returns null when no hole has a known GIR', () => {
    const r = makeRound({
      hole_scores: [makeHoleScore({ gir: null }), makeHoleScore({ gir: null })],
    })
    expect(ballStrikingStats([r]).girPct).toBeNull()
  })
})

describe('ballStrikingStats — proximityAvg (#575)', () => {
  const PIN_LAT = 35.4676
  const PIN_LNG = -97.5164

  it('falls back to the following putt distance when no pin coordinate exists', () => {
    // Synthetic-hole course: no pin on the hole or hole_score, and the
    // approach has no end coords — but it was followed by a 15 ft putt, so
    // proximity = 15 ft / 3 = 5 yd.
    const r = makeRound({
      hole_scores: [
        makeHoleScore({
          holes: makeHole({ par: 4, pin_lat: null, pin_lng: null }),
          shots: [
            makeShot({ shot_number: 1, lie_type: 'tee', distance_to_target: 400 }),
            makeShot({ shot_number: 2, lie_type: 'fairway', distance_to_target: 150 }),
            makeShot({ shot_number: 3, lie_type: 'green', putt_distance_ft: 15 }),
          ],
        }),
      ],
    })
    expect(ballStrikingStats([r]).proximityAvg).toBeCloseTo(5, 5)
  })

  it('still prefers pin geometry when a pin coordinate is present', () => {
    const r = makeRound({
      hole_scores: [
        makeHoleScore({
          holes: makeHole({ par: 4, pin_lat: PIN_LAT, pin_lng: PIN_LNG }),
          shots: [
            makeShot({ shot_number: 1, lie_type: 'tee', distance_to_target: 400 }),
            makeShot({
              shot_number: 2,
              lie_type: 'fairway',
              distance_to_target: 150,
              end_lat: PIN_LAT,
              end_lng: PIN_LNG,
            }),
            // A putt exists but pin-based proximity (0 yd, coincident) wins.
            makeShot({ shot_number: 3, lie_type: 'green', putt_distance_ft: 30 }),
          ],
        }),
      ],
    })
    expect(ballStrikingStats([r]).proximityAvg).toBeCloseTo(0, 5)
  })

  it('is null when there is neither a pin nor a following putt', () => {
    const r = makeRound({
      hole_scores: [
        makeHoleScore({
          holes: makeHole({ par: 4, pin_lat: null, pin_lng: null }),
          shots: [
            makeShot({ shot_number: 1, lie_type: 'tee', distance_to_target: 400 }),
            makeShot({ shot_number: 2, lie_type: 'fairway', distance_to_target: 150 }),
          ],
        }),
      ],
    })
    expect(ballStrikingStats([r]).proximityAvg).toBeNull()
  })
})

describe('statSparklines (#1354)', () => {
  // Two-hole rounds with hole_count 2, so each one counts as whole.
  const hole = (n: number, gir: boolean, score: number) =>
    makeHoleScore({ id: `hs${n}`, score, gir, holes: makeHole({ id: `h${n}`, number: n, par: 4 }), shots: [] })
  const whole = (id: string, played_at: string, o: Partial<DetailedRound>) =>
    makeRound({ id, played_at, hole_count: 2, ...o })
  // Newest first, as the rounds query returns them.
  const rounds = [
    // Ended early (1 of 2 holes): stays out of every line.
    whole('d', '2026-04-01', { fairways_hit: 1, fairways_total: 1, total_putts: 12, hole_scores: [hole(1, true, 4), hole(2, true, 0)] }),
    // 14/14 fairways, both greens hit (no up and down chance), 28 putts.
    whole('c', '2026-03-01', { fairways_hit: 14, fairways_total: 14, total_putts: 28, hole_scores: [hole(1, true, 4), hole(2, true, 4)] }),
    // No fairway data; one green missed and bogeyed (no up and down), 34 putts.
    whole('b', '2026-02-01', { total_putts: 34, hole_scores: [hole(1, true, 4), hole(2, false, 5)] }),
    // 7/14 fairways, one green missed and saved: GIR 50, up and down 100, 30 putts.
    whole('a', '2026-01-01', { fairways_hit: 7, fairways_total: 14, total_putts: 30, hole_scores: [hole(1, true, 4), hole(2, false, 4)] }),
  ]

  it('runs each headline formula on one whole round, oldest first', () => {
    const s = statSparklines(rounds)
    expect(s.girPct).toEqual([50, 50, 100])
    expect(s.puttsPerRound).toEqual([30, 34, 28])
  })

  it('a stat with data in fewer than 3 rounds has no line', () => {
    const s = statSparklines(rounds)
    // Fairways: rounds a and c only. Up and down: a (100) and b (0) only.
    expect(s.fairwayPct).toEqual([])
    expect(s.upAndDownPct).toEqual([])
  })

  it('keeps the last 10 rounds with data', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      whole(`r${i}`, `2026-01-${String(28 - i).padStart(2, '0')}`, { total_putts: 40 - i, hole_scores: [] }),
    )
    // r0 is newest (40 putts), r11 oldest (29): the oldest two drop.
    expect(statSparklines(many).puttsPerRound).toEqual([31, 32, 33, 34, 35, 36, 37, 38, 39, 40])
  })
})

describe('sparkPoints', () => {
  it('spreads points evenly with the highest at the top', () => {
    // 3 points over 100 wide: x 0, 50, 100. Range 30..50 over 20 tall: 50 → 0, 30 → 20, 40 → 10.
    expect(sparkPoints([30, 50, 40], 100, 20)).toEqual([
      { x: 0, y: 20 },
      { x: 50, y: 0 },
      { x: 100, y: 10 },
    ])
  })

  it('a flat series sits on the middle line', () => {
    expect(sparkPoints([32, 32, 32], 60, 20).map((p) => p.y)).toEqual([10, 10, 10])
  })
})

describe('shortGameStats — puttSplit (#1355)', () => {
  const hs = (n: number, putts: number | null, score = 4) =>
    makeHoleScore({ id: `hs${n}`, score, putts, holes: makeHole({ id: `h${n}`, number: n, par: 4 }), shots: [] })

  it('shares of putted holes with 1, 2 and 3+ putts', () => {
    // Putted holes: 1, 2, 2, 3, 4 → one 1-putt, two 2-putts, two 3+ of 5.
    // Left out: a chip-in (0), a hole with no putts logged, an unplayed hole.
    const round = makeRound({
      hole_scores: [hs(1, 1), hs(2, 2), hs(3, 2), hs(4, 3), hs(5, 4, 7), hs(6, 0, 3), hs(7, null), hs(8, 2, 0)],
    })
    expect(shortGameStats([round]).puttSplit).toEqual({
      holes: 5,
      buckets: [
        { putts: '1', count: 1, pct: 20 },
        { putts: '2', count: 2, pct: 40 },
        { putts: '3+', count: 2, pct: 40 },
      ],
    })
  })

  it('is null with no putts logged', () => {
    const round = makeRound({ hole_scores: [hs(1, null), hs(2, 0, 3)] })
    expect(shortGameStats([round]).puttSplit).toBeNull()
  })
})

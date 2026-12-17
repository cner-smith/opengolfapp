import { describe, expect, it } from 'vitest'
import {
  calculateRoundSG,
  perShotSG,
  startCategory,
  calculateShotSG,
  getExpectedStrokes,
  type ShotWithContext,
} from '../sg-calculator'
import { computeRoundSG } from '../sg'
import type { Shot } from '../types'
import type { Database } from '@oga/supabase'

type HoleRow = Database['public']['Tables']['holes']['Row']
type HoleScoreRow = Database['public']['Tables']['hole_scores']['Row']
type ShotRow = Database['public']['Tables']['shots']['Row']

// Build a ShotWithContext from a sparse spec — keeps tests readable.
function shot(
  spec: Partial<Shot> & {
    par: number
    isLastShot: boolean
    shotNumber: number
  },
): ShotWithContext {
  return {
    id: spec.id ?? `shot-${spec.shotNumber}`,
    holeScoreId: spec.holeScoreId ?? 'hs',
    userId: spec.userId ?? 'user',
    shotNumber: spec.shotNumber,
    par: spec.par,
    isLastShot: spec.isLastShot,
    distanceToTarget: spec.distanceToTarget,
    lieType: spec.lieType,
    puttDistanceFt: spec.puttDistanceFt,
    puttResult: spec.puttResult,
    penalty: spec.penalty ?? false,
    ob: spec.ob ?? false,
  }
}

describe('getExpectedStrokes — direct', () => {
  it('approach 150 yd for scratch player → 3.12 (table value)', () => {
    expect(getExpectedStrokes('approach', 150, undefined, 0)).toBe(3.12)
  })

  it('startCategory: around-green inside 30 yd, tee line only for the tee shot', () => {
    expect(startCategory(20, true)).toBe('around_green')
    expect(startCategory(400, true)).toBe('off_tee')
    expect(startCategory(400, false)).toBe('approach')
  })

  it("off_tee uses Broadie's tee line, not the approach table (#998)", () => {
    // bracket 0: (2.38 + 0.41·0.25) + (0.0041 + 0.0025·0.25)·150 = 3.19125
    expect(getExpectedStrokes('off_tee', 150, undefined, 0)).toBeCloseTo(3.19125, 6)
  })

  it('a good drive on a long par 4 gains a little for every bracket (#998)', () => {
    // 470-yd par 4, 250-yd drive to the fairway (220 left). Before #998 the tee
    // clamped at the approach table's 225-yd value and this read ~−1.0.
    for (const h of [0, 5, 10, 15, 20, 25, 30]) {
      const sg = calculateRoundSG(
        [
          shot({ shotNumber: 1, par: 4, isLastShot: false, lieType: 'tee', distanceToTarget: 470 }),
          shot({ shotNumber: 2, par: 4, isLastShot: false, lieType: 'fairway', distanceToTarget: 220 }),
        ],
        h,
      )
      expect(sg.offTee).toBeGreaterThan(-0.1)
      expect(sg.offTee).toBeLessThan(1)
    }
  })

  it('around_green 5 yd for scratch player → 2.18', () => {
    expect(getExpectedStrokes('around_green', 5, undefined, 0)).toBe(2.18)
  })

  it('putting needs the feet distance, ignores yards', () => {
    expect(getExpectedStrokes('putting', undefined, 10, 0)).toBe(1.37)
  })

  it('returns null when the required distance is missing', () => {
    expect(getExpectedStrokes('approach', undefined, undefined, 15)).toBeNull()
    expect(getExpectedStrokes('putting', undefined, undefined, 15)).toBeNull()
  })

  it('clamps to bracket — handicap 50 reads from the 30-bracket table', () => {
    // High handicap clamps to bracket 30. From 150 yd that's 5.01.
    expect(getExpectedStrokes('approach', 150, undefined, 50)).toBe(5.01)
  })
})

describe('calculateShotSG (pure formula)', () => {
  it('SG = start − end − 1 — neutral when no progress made', () => {
    expect(calculateShotSG(3.0, 2.0)).toBe(0)
  })

  it('positive when end is much closer than start', () => {
    expect(calculateShotSG(4.0, 2.0)).toBe(1)
    expect(calculateShotSG(3.5, 1.0)).toBe(1.5)
  })

  it('negative when expected progress was not made', () => {
    expect(calculateShotSG(3.0, 2.5)).toBe(-0.5)
    expect(calculateShotSG(2.0, 2.0)).toBe(-1)
  })
})

describe('calculateRoundSG — driveable par 4', () => {
  // Drive that leaves 70 yd, wedge to 10 ft, 1-putt holed.
  // Hand-computed against the baselines in sg-baselines.ts so the
  // assertions catch a baseline-table or formula regression.
  function buildRound(): ShotWithContext[] {
    return [
      shot({ shotNumber: 1, par: 4, isLastShot: false, lieType: 'tee', distanceToTarget: 350 }),
      shot({ shotNumber: 2, par: 4, isLastShot: false, lieType: 'fairway', distanceToTarget: 70 }),
      shot({ shotNumber: 3, par: 4, isLastShot: false, lieType: 'green', puttDistanceFt: 10 }),
      shot({ shotNumber: 4, par: 4, isLastShot: true, lieType: 'green', puttDistanceFt: 1, puttResult: 'made' }),
    ]
  }

  it('off-tee SG = 0.91 for hcp 20 — drive cleared 280 yd', () => {
    // start (off_tee, 350 yd → tee line, w = 25/20) = 2.8925 + 0.007225·350 = 5.42125
    // end (next shot from 70 yd fairway, APPROACH[20][70] interp) = 3.508
    // SG = 5.42125 − 3.508 − 1 = 0.913 (a 280-yd drive is a big gain for a 20)
    const sg = calculateRoundSG(buildRound(), 20)
    expect(sg.offTee).toBeCloseTo(0.913, 2)
  })

  it('approach SG = 0.75 for hcp 20 — wedge to 10 ft', () => {
    // start (approach, 70 yd → APPROACH[20] interp) = 3.508
    // end (next shot 10 ft on green, PUTTING[20][10]) = 1.76
    // SG = 3.508 − 1.76 − 1 = 0.748
    const sg = calculateRoundSG(buildRound(), 20)
    expect(sg.approach).toBeCloseTo(0.748, 2)
  })

  it('putting SG = -0.24 for hcp 20 — left a 1 ft second, holed', () => {
    // PUTTING_BASELINES[20] minimum key is 3 ft, so 1 ft tap-ins
    // clamp to PUTTING[20][3] = 1.13. The second putt then "earns"
    // 1.13 - 0 - 1 = 0.13 because the last-shot endExpected is 0.
    //
    // putt 1 (10 ft → 1.76) → next 1 ft (clamped 3 ft → 1.13): -0.37
    // putt 2 (1 ft [clamped], last + holed): 1.13 − 0 − 1 = 0.13
    // putting total = -0.24
    const sg = calculateRoundSG(buildRound(), 20)
    expect(sg.putting).toBeCloseTo(-0.24, 2)
  })
})

describe('calculateRoundSG — 3-putt from 6 feet (handicap 0)', () => {
  // Approach from 150 yd → green 6 ft, 3-putt for bogey.
  const ROUND: ShotWithContext[] = [
    shot({ shotNumber: 1, par: 4, isLastShot: false, lieType: 'tee', distanceToTarget: 380 }),
    shot({ shotNumber: 2, par: 4, isLastShot: false, lieType: 'fairway', distanceToTarget: 150 }),
    // Three-putt from 6 ft.
    shot({ shotNumber: 3, par: 4, isLastShot: false, lieType: 'green', puttDistanceFt: 6 }),
    shot({ shotNumber: 4, par: 4, isLastShot: false, lieType: 'green', puttDistanceFt: 1.5 }),
    shot({ shotNumber: 5, par: 4, isLastShot: true, lieType: 'green', puttDistanceFt: 0.5, puttResult: 'made' }),
  ]

  it('putting SG = -1.81 — pinned to the hand-computed value', () => {
    // PUTTING_BASELINES[0]'s minimum key is 3 ft, so any distance ≤3
    // ft clamps to PUTTING[0][3] = 1.03. That's why the math below
    // shows 1.5 ft and 0.5 ft both expecting 1.03 strokes — the
    // baseline table simply doesn't model sub-3-ft tap-ins, and a putt
    // from 1.5 ft to 0.5 ft therefore "earns" SG = 1.03 - 1.03 - 1
    // = -1.0 (it cost a stroke without changing the expected). This
    // is a documented coarseness in the baseline tables, not a logic
    // bug in calculateRoundSG.
    //
    // putt 1 (6 ft → 1.193, next 1.5 ft → 1.03 [clamped]): -0.837
    // putt 2 (1.5 ft → 1.03 [clamped], next 0.5 ft → 1.03 [clamped]): -1.0
    // putt 3 (0.5 ft → 1.03 [clamped], holed → 0): 0.03
    // sum = -1.807
    const sg = calculateRoundSG(ROUND, 0)
    expect(sg.putting).toBeCloseTo(-1.807, 2)
  })

  it('round total ≈ -0.72 strokes lost — 3-putt drags it negative', () => {
    // offTee: tee line 380 yd (bracket 0) = 2.4825 + 0.004725·380 = 4.278 → 150 yd
    // fairway 3.12 → +0.158 (was −0.67 when the tee clamped at 225, #998)
    // offTee(0.158) + approach(0.927) + putting(-1.807) ≈ -0.72
    const sg = calculateRoundSG(ROUND, 0)
    expect(sg.total).toBeCloseTo(-0.72, 1)
  })
})

describe('calculateRoundSG — holing out from 50 yards', () => {
  // Par 4 holed from 50 yd on shot 2 (eagle 2). isLastShot=true on
  // shot 2 means the SG calc treats endExpected as 0.
  const ROUND: ShotWithContext[] = [
    shot({ shotNumber: 1, par: 4, isLastShot: false, lieType: 'tee', distanceToTarget: 380 }),
    shot({ shotNumber: 2, par: 4, isLastShot: true, lieType: 'fairway', distanceToTarget: 50 }),
  ]

  it('scratch hole-out from 50 yd → +1.60 strokes gained', () => {
    // APPROACH[0][50] = 2.6, end = 0 → SG = 1.6
    const sg = calculateRoundSG(ROUND, 0)
    expect(sg.approach).toBeCloseTo(1.6, 2)
  })

  it('hcp-20 hole-out from 50 yd → +2.30 strokes gained', () => {
    // APPROACH[20][50] = 3.30 → SG = 2.30. Higher-handicap players
    // gain more from the same magic shot because their baseline is
    // worse — ~0.7 strokes more than scratch in this scenario.
    const sg = calculateRoundSG(ROUND, 20)
    expect(sg.approach).toBeCloseTo(2.3, 2)
    const scratch = calculateRoundSG(ROUND, 0).approach
    expect(sg.approach - scratch).toBeGreaterThan(0.5)
  })
})

describe('calculateRoundSG — empty / degenerate inputs', () => {
  it('no shots → all-zero breakdown', () => {
    const sg = calculateRoundSG([], 15)
    expect(sg.offTee).toBe(0)
    expect(sg.approach).toBe(0)
    expect(sg.aroundGreen).toBe(0)
    expect(sg.putting).toBe(0)
    expect(sg.total).toBe(0)
  })

  it('par-3 tee shot routes to approach, not off-tee', () => {
    // Off-tee category is reserved for par 4/5 — par 3 tee shots count
    // as approach in SG analysis. So a par-3 round should have offTee=0
    // even though the player did hit a tee shot.
    const round: ShotWithContext[] = [
      shot({ shotNumber: 1, par: 3, isLastShot: false, lieType: 'tee', distanceToTarget: 150 }),
      shot({ shotNumber: 2, par: 3, isLastShot: false, lieType: 'green', puttDistanceFt: 25 }),
      shot({ shotNumber: 3, par: 3, isLastShot: true, lieType: 'green', puttDistanceFt: 0.5, puttResult: 'made' }),
    ]
    const sg = calculateRoundSG(round, 15)
    expect(sg.offTee).toBe(0)
  })
})

describe('computeRoundSG (sg.ts) — DB row → result adapter', () => {
  // Build minimal DB rows. Only the fields computeRoundSG reads matter.
  function holeRow(overrides: Partial<HoleRow>): HoleRow {
    return {
      id: overrides.id ?? 'h1',
      course_id: overrides.course_id ?? 'c',
      loop_of: null,
      number: overrides.number ?? 1,
      par: overrides.par ?? 4,
      par_source: overrides.par_source ?? null,
      yards: overrides.yards ?? 380,
      stroke_index: overrides.stroke_index ?? 1,
      tee_lat: overrides.tee_lat ?? null,
      tee_lng: overrides.tee_lng ?? null,
      pin_lat: overrides.pin_lat ?? null,
      pin_lng: overrides.pin_lng ?? null,
    }
  }

  function holeScoreRow(overrides: Partial<HoleScoreRow>): HoleScoreRow {
    return {
      id: overrides.id ?? 'hs',
      round_id: overrides.round_id ?? 'r',
      green_stimp: null,
      hole_id: overrides.hole_id ?? 'h1',
      score: overrides.score ?? 4,
      par: overrides.par ?? null,
      putts: overrides.putts ?? null,
      penalties: overrides.penalties ?? 0,
      fairway_hit: overrides.fairway_hit ?? null,
      gir: overrides.gir ?? null,
      finished_at: overrides.finished_at ?? null,
      pin_lat: overrides.pin_lat ?? null,
      pin_lng: overrides.pin_lng ?? null,
      sg_off_tee: overrides.sg_off_tee ?? null,
      sg_approach: overrides.sg_approach ?? null,
      sg_around_green: overrides.sg_around_green ?? null,
      sg_putting: overrides.sg_putting ?? null,
      stroke_index: overrides.stroke_index ?? null,
    }
  }

  function shotRow(overrides: Partial<ShotRow>): ShotRow {
    return {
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
      contact: null,
      shape: null,
      start_line: null,
      start_source: null,
      penalty: overrides.penalty ?? false,
      ob: overrides.ob ?? false,
      aim_offset_yards: overrides.aim_offset_yards ?? null,
      break_direction: overrides.break_direction ?? null,
      break_direction_vertical: overrides.break_direction_vertical ?? null,
      break_direction_horizontal: overrides.break_direction_horizontal ?? null,
      putt_result: overrides.putt_result ?? null,
      putt_distance_result: overrides.putt_distance_result ?? null,
      putt_direction_result: overrides.putt_direction_result ?? null,
      putt_distance_ft: overrides.putt_distance_ft ?? null,
      putt_slope_pct: overrides.putt_slope_pct ?? null,
      green_speed: overrides.green_speed ?? null,
      notes: overrides.notes ?? null,
      created_at: overrides.created_at ?? '2026-01-01T00:00:00Z',
    }
  }

  it('aggregates totals across multiple holes', () => {
    const holes = [
      holeRow({ id: 'h1', par: 4 }),
      holeRow({ id: 'h2', par: 4 }),
    ]
    const holeScores = [
      holeScoreRow({ id: 'hs1', hole_id: 'h1', score: 4, putts: 2, fairway_hit: true, gir: true }),
      holeScoreRow({ id: 'hs2', hole_id: 'h2', score: 5, putts: 2, fairway_hit: false, gir: false }),
    ]
    const shots = [
      shotRow({ shot_number: 1, hole_score_id: 'hs1', lie_type: 'tee', distance_to_target: 380 }),
      shotRow({ shot_number: 2, hole_score_id: 'hs1', lie_type: 'green', putt_distance_ft: 5 }),
      shotRow({ shot_number: 1, hole_score_id: 'hs2', lie_type: 'tee', distance_to_target: 380 }),
    ]
    const result = computeRoundSG({ holes, holeScores, shots, handicap: 15 })
    expect(result.totals.totalScore).toBe(9)
    expect(result.totals.totalPutts).toBe(4)
    expect(result.totals.fairwaysHit).toBe(1)
    expect(result.totals.fairwaysTotal).toBe(2)
    expect(result.totals.gir).toBe(1)
  })

  it('skips hole_scores with no shots — no crash', () => {
    const holes = [holeRow({ id: 'h1', par: 4 })]
    const holeScores = [holeScoreRow({ id: 'hs1', hole_id: 'h1', score: 4 })]
    const result = computeRoundSG({ holes, holeScores, shots: [], handicap: 15 })
    expect(result.round.total).toBe(0)
    expect(result.perHoleScore).toEqual({})
  })

  // #1884: the last row of a hole was booked as holed whatever the score, so a
  // hole logged without its putts credited the approach with holing out.
  it('a hole with fewer shot rows than strokes gets no SG (a gap, not a holed finish)', () => {
    const holes = [holeRow({ id: 'h1', par: 4 })]
    const holeScores = [holeScoreRow({ id: 'hs1', hole_id: 'h1', score: 4, putts: 2 })]
    const shots = [
      shotRow({ shot_number: 1, hole_score_id: 'hs1', lie_type: 'tee', distance_to_target: 380 }),
      shotRow({ shot_number: 2, hole_score_id: 'hs1', lie_type: 'fairway', distance_to_target: 150 }),
    ]
    const result = computeRoundSG({ holes, holeScores, shots, handicap: 15 })
    // Before: the 150-yd approach "holed", 3.95 − 0 − 1 = +2.95.
    expect(result.round).toEqual({ offTee: 0, approach: 0, aroundGreen: 0, putting: 0, total: 0 })
    expect(result.counted).toEqual({ offTee: false, approach: false, aroundGreen: false, putting: false })
    // Kept as a hole with nothing counted, so the finish writes its SG as nulls
    // over anything stamped before.
    expect(result.perHoleCounted.hs1).toEqual({ offTee: false, approach: false, aroundGreen: false, putting: false })
    expect(result.totals.totalScore).toBe(4)
  })

  it('OB and penalty rows carry their penalty stroke toward the score', () => {
    const holes = [holeRow({ id: 'h1', par: 4 })]
    const holeScores = [holeScoreRow({ id: 'hs1', hole_id: 'h1', score: 5 })]
    const shots = [
      shotRow({ shot_number: 1, hole_score_id: 'hs1', lie_type: 'tee', distance_to_target: 380, penalty: true }),
      shotRow({ shot_number: 2, hole_score_id: 'hs1', lie_type: 'rough', distance_to_target: 150 }),
      shotRow({ shot_number: 3, hole_score_id: 'hs1', lie_type: 'green', putt_distance_ft: 10 }),
      shotRow({ shot_number: 4, hole_score_id: 'hs1', lie_type: 'green', putt_distance_ft: 3, putt_result: 'made' }),
    ]
    const result = computeRoundSG({ holes, holeScores, shots, handicap: 15 })
    expect(result.counted).toEqual({ offTee: true, approach: true, aroundGreen: false, putting: true })
    // The same four rows without the penalty are a stroke short of 5.
    const unflagged = shots.map((s) => ({ ...s, penalty: false }))
    const short = computeRoundSG({ holes, holeScores, shots: unflagged, handicap: 15 })
    expect(short.counted).toEqual({ offTee: false, approach: false, aroundGreen: false, putting: false })
  })

  it('par-3 holes do not contribute to fairwaysTotal', () => {
    const holes = [holeRow({ id: 'h1', par: 3 })]
    const holeScores = [holeScoreRow({ id: 'hs1', hole_id: 'h1', score: 3 })]
    const result = computeRoundSG({ holes, holeScores, shots: [], handicap: 15 })
    expect(result.totals.fairwaysTotal).toBe(0)
    expect(result.totals.fairwaysHit).toBe(0)
  })
})

describe('perShotSG', () => {
  it('values each shot of a hole, OB replay included, and skips what it cannot value', () => {
    // Bracket 15. OB drive from 400 (tee line 5.43) replayed from the tee:
    //   5.43 − 5.43 − 1 − 1 = −2, off tee. Re-tee to 150 (3.95): 5.43 − 3.95 − 1 = 0.48,
    //   off tee. 150 yd shot to a row with no distance: its end can't be valued → null.
    const out = perShotSG(
      [
        shot({ shotNumber: 1, par: 4, isLastShot: false, lieType: 'tee', distanceToTarget: 400, ob: true }),
        shot({ shotNumber: 2, par: 4, isLastShot: false, lieType: 'rough', distanceToTarget: 400 }),
        shot({ shotNumber: 3, par: 4, isLastShot: false, lieType: 'fairway', distanceToTarget: 150 }),
        shot({ shotNumber: 4, par: 4, isLastShot: true, lieType: 'rough' }),
      ],
      15,
    )
    expect(out[0]!.category).toBe('off_tee')
    expect(out[0]!.sg).toBeCloseTo(-2, 6)
    expect(out[1]!.category).toBe('off_tee')
    expect(out[1]!.sg).toBeCloseTo(0.48, 6)
    expect(out[2]).toBeNull()
    expect(out[3]).toBeNull()
  })
})

describe('calculateRoundSG — penalty / OB attribution', () => {
  function buildClean(): ShotWithContext[] {
    return [
      shot({ shotNumber: 1, par: 4, isLastShot: false, lieType: 'tee', distanceToTarget: 380 }),
      shot({ shotNumber: 2, par: 4, isLastShot: true, lieType: 'fairway', distanceToTarget: 50 }),
    ]
  }

  it('penalty stroke subtracts 1 from the affected category SG', () => {
    const withPenalty: ShotWithContext[] = [
      shot({ shotNumber: 1, par: 4, isLastShot: false, lieType: 'tee', distanceToTarget: 380, penalty: true }),
      shot({ shotNumber: 2, par: 4, isLastShot: true, lieType: 'fairway', distanceToTarget: 50 }),
    ]
    const a = calculateRoundSG(buildClean(), 15)
    const b = calculateRoundSG(withPenalty, 15)
    expect(b.offTee).toBeCloseTo(a.offTee - 1, 6)
    // Approach SG and other categories unchanged.
    expect(b.approach).toBeCloseTo(a.approach, 6)
  })

  // The clean hole again with the drive replayed: tee 380 → 150 → holed.
  function retee(flags: Partial<Shot>): { clean: ShotWithContext[]; replayed: ShotWithContext[] } {
    return {
      clean: [
        shot({ shotNumber: 1, par: 4, isLastShot: false, lieType: 'tee', distanceToTarget: 380 }),
        shot({ shotNumber: 2, par: 4, isLastShot: true, lieType: 'fairway', distanceToTarget: 150 }),
      ],
      replayed: [
        shot({ shotNumber: 1, par: 4, isLastShot: false, lieType: 'tee', distanceToTarget: 380, ...flags }),
        // The re-tee: same spot, so the OB shot ends where it started (#1094).
        shot({ shotNumber: 2, par: 4, isLastShot: false, lieType: 'rough', distanceToTarget: 380 }),
        shot({ shotNumber: 3, par: 4, isLastShot: true, lieType: 'fairway', distanceToTarget: 150 }),
      ],
    }
  }

  it('an OB replayed from the same spot costs exactly 2 strokes off the tee', () => {
    // Stroke and distance: the OB shot ends where it started (−1) plus the
    // penalty stroke (−1). The re-tee is a tee shot whatever its inferred lie,
    // so everything else matches the clean hole.
    const { clean, replayed } = retee({ ob: true })
    const a = calculateRoundSG(clean, 15)
    const b = calculateRoundSG(replayed, 15)
    expect(b.offTee).toBeCloseTo(a.offTee - 2, 6)
    expect(b.approach).toBeCloseTo(a.approach, 6)
  })

  it('OB and penalty stack — both flags subtract together, not double', () => {
    // `penalty || ob`: a shot flagged with both still takes ONE penalty
    // stroke — exactly −2, not −3.
    const { clean, replayed } = retee({ ob: true, penalty: true })
    const a = calculateRoundSG(clean, 15)
    const b = calculateRoundSG(replayed, 15)
    expect(b.offTee).toBeCloseTo(a.offTee - 2, 6)
  })
})

import { describe, expect, it } from 'vitest'
import { finishRoundPlan, holesAsPlayed, roundSGPatch, shouldAskForReview, type FinishRoundInput } from '../finish-round'
import type { Database } from '@oga/supabase'

type HoleRow = Database['public']['Tables']['holes']['Row']
type HoleScoreRow = Database['public']['Tables']['hole_scores']['Row']
type ShotRow = Database['public']['Tables']['shots']['Row']
type CourseTeeRow = Database['public']['Tables']['course_tees']['Row']
type HoleTeeRow = Database['public']['Tables']['hole_tees']['Row']

function hole(o: Partial<HoleRow> & { id: string }): HoleRow {
  return {
    course_id: 'c', loop_of: null, number: 1, par: 4, par_source: null, yards: 400, stroke_index: null,
    tee_lat: null, tee_lng: null, pin_lat: null, pin_lng: null, ...o,
  }
}

function hs(o: Partial<HoleScoreRow> & { id: string; hole_id: string }): HoleScoreRow {
  return {
    round_id: 'r', score: 0, par: null, putts: null, penalties: 0, fairway_hit: null, gir: null, finished_at: null,
    pin_lat: null, pin_lng: null, sg_off_tee: null, sg_approach: null, sg_around_green: null, sg_putting: null,
    stroke_index: null, green_stimp: null, ...o,
  }
}

function shot(o: Partial<ShotRow> & { hole_score_id: string; shot_number: number }): ShotRow {
  return {
    id: `${o.hole_score_id}-${o.shot_number}`, user_id: 'u', start_lat: null, start_lng: null, start_source: null, end_lat: null,
    end_lng: null, aim_lat: null, aim_lng: null, distance_to_target: null, club: null, lie_type: null, lie_slope: null,
    lie_slope_forward: null, lie_slope_side: null, shot_result: null, contact: null, shape: null, start_line: null,
    penalty: false, ob: false, aim_offset_yards: null, break_direction: null, break_direction_vertical: null,
    break_direction_horizontal: null, putt_result: null, putt_distance_result: null, putt_direction_result: null,
    putt_distance_ft: null, putt_slope_pct: null, green_speed: null, notes: null, created_at: '2026-01-01T00:00:00Z',
    ...o,
  }
}

function tee(o: Partial<CourseTeeRow> & { id: string }): CourseTeeRow {
  return {
    course_id: 'c', course_rating: null, created_at: '2026-01-01T00:00:00Z', created_by: null, is_primary: false,
    par: null, slope_rating: null, tee_color: 'white', tee_name: null, total_yards: null, ...o,
  }
}

function holeTee(o: Partial<HoleTeeRow> & { hole_id: string; course_tee_id: string }): HoleTeeRow {
  return {
    id: `${o.course_tee_id}-${o.hole_id}`, par: null, stroke_index: null, tee_lat: null, tee_lng: null, yards: null,
    ...o,
  }
}

function input(o: Partial<FinishRoundInput>): FinishRoundInput {
  return {
    holes: [], holeScores: [], shots: [], tees: [], holeTees: [], courseTeeId: null, teeColor: null, roundHoleCount: null,
    handicap: 15, ...o,
  }
}

// All SG below at handicap 15 → bracket 15 (sg-baselines.ts):
//   putting 3 ft 1.10 · 10 ft 1.65 · approach 150 yd 3.95 · around green 10 yd 2.73
//   tee line, w = (15 + 5) / 20 = 1: 2.79 + 0.0066·d → 400 yd 5.43, 150 yd 3.78
// Shot SG = start − end − 1 (− 1 more for a penalty / OB stroke).
describe('finishRoundPlan', () => {
  it('OB hole stamped 0: score repaired to rows + OB, fairway/GIR filled, around-green null', () => {
    // Par 4, 400 yd. Rows: tee OB · re-tee · 150 yd fairway · 10 ft putt · 3 ft putt made.
    // Score: 5 rows + 1 OB stroke = 6 (was stamped 0).
    //   1 OB drive: 5.43 − 5.43 (replay, same spot) − 1 − 1 = −2.00 (off tee)
    //   2 re-tee:   5.43 − 3.95 − 1 = 0.48 (off tee, replay keeps the category)
    //   3 approach: 3.95 − 1.65 − 1 = 1.30
    //   4 putt:     1.65 − 1.10 − 1 = −0.45
    //   5 putt:     1.10 − 0    − 1 = 0.10
    // off tee −1.52, approach 1.30, around green: no shot → null, putting −0.35, total −0.57.
    // Fairway: shot 2 starts on the tee → false. GIR: first green start is shot 4 > par − 1 − OB = 2 → false.
    const plan = finishRoundPlan(
      input({
        holes: [hole({ id: 'h1' })],
        holeScores: [hs({ id: 'a', hole_id: 'h1', score: 0 })],
        shots: [
          shot({ hole_score_id: 'a', shot_number: 1, lie_type: 'tee', distance_to_target: 400, ob: true }),
          shot({ hole_score_id: 'a', shot_number: 2, lie_type: 'tee', distance_to_target: 400 }),
          shot({ hole_score_id: 'a', shot_number: 3, lie_type: 'fairway', distance_to_target: 150 }),
          shot({ hole_score_id: 'a', shot_number: 4, lie_type: 'green', putt_distance_ft: 10 }),
          shot({ hole_score_id: 'a', shot_number: 5, lie_type: 'green', putt_distance_ft: 3, putt_result: 'made' }),
        ],
      }),
    )
    expect(plan).toEqual({
      inferUpserts: [{ id: 'a', round_id: 'r', hole_id: 'h1', score: 6, fairway_hit: false, gir: false }],
      sgRows: [
        { id: 'a', round_id: 'r', hole_id: 'h1', score: 6, sg_off_tee: -1.52, sg_approach: 1.3, sg_around_green: null, sg_putting: -0.35 },
      ],
      roundPatch: {
        sg_off_tee: -1.52, sg_approach: 1.3, sg_around_green: null, sg_putting: -0.35, sg_total: -0.57,
        total_score: 6, total_putts: null, fairways_hit: 0, fairways_total: 1, gir: 0,
        course_tee_id: null, score_differential: null,
      },
      differential: null,
    })
  })

  it('par override: a par 4 played as a par 3 has no tee shot and no fairway', () => {
    // hole_scores.par 3 overrides the course's 4. Tee shot 150 yd on a par 3 is approach:
    //   1: 3.95 − 1.65 − 1 = 1.30 · 2: 1.65 − 1.10 − 1 = −0.45 · 3: 1.10 − 1 = 0.10
    // (As a par 4 it would be off tee: 3.78 − 1.65 − 1 = 1.13, and count a fairway.)
    // approach 1.30, putting −0.35, off tee + around green null, total 0.95.
    // GIR: first green start shot 2 ≤ 3 − 1 = 2 → true. Fairway: par 3 → stays null.
    const plan = finishRoundPlan(
      input({
        holes: [hole({ id: 'h1', par: 4 })],
        holeScores: [hs({ id: 'a', hole_id: 'h1', score: 3, par: 3, putts: 2 })],
        shots: [
          shot({ hole_score_id: 'a', shot_number: 1, lie_type: 'tee', distance_to_target: 150 }),
          shot({ hole_score_id: 'a', shot_number: 2, lie_type: 'green', putt_distance_ft: 10 }),
          shot({ hole_score_id: 'a', shot_number: 3, lie_type: 'green', putt_distance_ft: 3 }),
        ],
      }),
    )
    expect(plan.inferUpserts).toEqual([{ id: 'a', round_id: 'r', hole_id: 'h1', score: 3, fairway_hit: null, gir: true }])
    expect(plan.sgRows).toEqual([
      { id: 'a', round_id: 'r', hole_id: 'h1', score: 3, sg_off_tee: null, sg_approach: 1.3, sg_around_green: null, sg_putting: -0.35 },
    ])
    expect(plan.roundPatch).toEqual({
      sg_off_tee: null, sg_approach: 1.3, sg_around_green: null, sg_putting: -0.35, sg_total: 0.95,
      total_score: 3, total_putts: 2, fairways_hit: null, fairways_total: null, gir: 1,
      course_tee_id: null, score_differential: null,
    })
  })

  it('rated 18-hole tee: differential from the net-double-bogey gross; no shots → every SG null', () => {
    // 18 par 4s (par 72), stroke index 1..18, tee found by colour (case-insensitive): rating 70.0, slope 113.
    // Holes 1–17 score 5, hole 18 (SI 18) scores 9: gross 94.
    // Handicap 18. Course handicap = round(18·113/113 + (70 − 72)) = 16.
    // 16 strokes over 18 holes: SI 1–16 get 1 (cap par + 2 + 1 = 7), SI 17–18 get 0 (cap 6).
    // Adjusted = 17·5 + min(9, 6) = 91. Differential = (91 − 70)·113/113 = 21.0.
    const holes = Array.from({ length: 18 }, (_, i) => hole({ id: `h${i + 1}`, number: i + 1, stroke_index: i + 1 }))
    const holeScores = holes.map((h, i) => hs({ id: `s${i + 1}`, hole_id: h.id, score: i === 17 ? 9 : 5 }))
    const plan = finishRoundPlan(
      input({
        holes,
        holeScores,
        tees: [tee({ id: 't1', tee_color: 'white', course_rating: 70, slope_rating: 113 })],
        teeColor: 'White',
        roundHoleCount: 18,
        handicap: 18,
      }),
    )
    expect(plan).toEqual({
      inferUpserts: [],
      sgRows: [],
      roundPatch: {
        sg_off_tee: null, sg_approach: null, sg_around_green: null, sg_putting: null, sg_total: null,
        // No fairway or GIR recorded on any hole: null, not 0 of 18.
        total_score: 94, total_putts: null, fairways_hit: null, fairways_total: null, gir: null,
        course_tee_id: 't1', score_differential: 21,
      },
      differential: 21,
    })
  })

  // #1883: WHS turns a 9-hole score into an 18-hole differential with the
  // 9-hole rating plus an expected score (Rule 5.1b, 2024). OGA has neither,
  // so a 9 gets no differential and never feeds the index.
  it('a whole 9 on a rated tee: no differential', () => {
    const holes = Array.from({ length: 9 }, (_, i) => hole({ id: `h${i + 1}`, number: i + 1, stroke_index: i + 1 }))
    const holeScores = holes.map((h) => hs({ id: `s${h.id}`, hole_id: h.id, score: 5 }))
    const plan = finishRoundPlan(
      input({ holes, holeScores, tees: [tee({ id: 't1', course_rating: 35, slope_rating: 113 })], courseTeeId: 't1', roundHoleCount: 9 }),
    )
    expect(plan.differential).toBeNull()
    expect(plan.roundPatch).toMatchObject({ total_score: 45, course_tee_id: 't1', score_differential: null })
  })

  it('a 9-hole course carrying an 18-hole rating gives no runaway plus differential (prod 16d4cb73)', () => {
    // A beginner's 45 on nine holes against 62.5 / 114 (the 18-hole rating): before #1883 this
    // stamped (45 − 62.5)·113/114 = −17.3, and three such rounds made a plus-19 index.
    const holes = Array.from({ length: 9 }, (_, i) => hole({ id: `h${i + 1}`, number: i + 1, par: i < 7 ? 4 : 3 }))
    const holeScores = holes.map((h) => hs({ id: `s${h.id}`, hole_id: h.id, score: 5 }))
    const plan = finishRoundPlan(
      input({ holes, holeScores, tees: [tee({ id: 't1', course_rating: 62.5, slope_rating: 114 })], courseTeeId: 't1', roundHoleCount: null, handicap: 36 }),
    )
    expect(plan.differential).toBeNull()
  })

  it('a hole short of its score writes null SG over what an earlier finish stamped (#1884)', () => {
    const holes = [hole({ id: 'h1' })]
    const holeScores = [hs({ id: 'a', hole_id: 'h1', score: 4, sg_approach: 2.95, sg_off_tee: 0.35 })]
    const shots = [
      shot({ hole_score_id: 'a', shot_number: 1, lie_type: 'tee', distance_to_target: 380 }),
      shot({ hole_score_id: 'a', shot_number: 2, lie_type: 'fairway', distance_to_target: 150 }),
    ]
    const plan = finishRoundPlan(input({ holes, holeScores, shots }))
    expect(plan.sgRows).toEqual([
      { id: 'a', round_id: 'r', hole_id: 'h1', score: 4, sg_off_tee: null, sg_approach: null, sg_around_green: null, sg_putting: null },
    ])
    expect(plan.roundPatch.sg_total).toBeNull()
  })

  it('unrated tee: no differential, the round keeps its tee', () => {
    const holes = Array.from({ length: 9 }, (_, i) => hole({ id: `h${i + 1}`, number: i + 1, stroke_index: i + 1 }))
    const holeScores = holes.map((h, i) => hs({ id: `s${i + 1}`, hole_id: h.id, score: 5 }))
    const plan = finishRoundPlan(
      input({ holes, holeScores, tees: [tee({ id: 't2', slope_rating: 113 })], courseTeeId: 't2', roundHoleCount: 9 }),
    )
    expect(plan.differential).toBeNull()
    expect(plan.roundPatch.score_differential).toBeNull()
    expect(plan.roundPatch.course_tee_id).toBe('t2')
    expect(plan.roundPatch.total_score).toBe(45)
  })

  it('no putts and no tee shot: putting and off tee are null, not 0', () => {
    // Par 3: 150 yd tee shot (approach) to 10 yd off the green, chipped in.
    //   1: 3.95 − 2.73 − 1 = 0.22 (approach) · 2: 2.73 − 0 − 1 = 1.73 (around green). Total 1.95.
    // GIR: no green start; holed out on stroke 2 > par − 2 = 1 → false.
    const plan = finishRoundPlan(
      input({
        holes: [hole({ id: 'h1', par: 3 })],
        holeScores: [hs({ id: 'a', hole_id: 'h1', score: 2, putts: 0 })],
        shots: [
          shot({ hole_score_id: 'a', shot_number: 1, lie_type: 'tee', distance_to_target: 150 }),
          shot({ hole_score_id: 'a', shot_number: 2, lie_type: 'rough', distance_to_target: 10 }),
        ],
      }),
    )
    expect(plan.roundPatch).toEqual({
      sg_off_tee: null, sg_approach: 0.22, sg_around_green: 1.73, sg_putting: null, sg_total: 1.95,
      total_score: 2, total_putts: null, fairways_hit: null, fairways_total: null, gir: 0,
      course_tee_id: null, score_differential: null,
    })
    expect(plan.inferUpserts).toEqual([{ id: 'a', round_id: 'r', hole_id: 'h1', score: 2, fairway_hit: null, gir: false }])
  })

  it('shots that cannot be valued count for no category', () => {
    // Par 3: tee shot 150 yd, then a putt with no length. The putt's start can't be valued,
    // so neither can the tee shot's end: both null, every category null, sg_total null.
    const plan = finishRoundPlan(
      input({
        holes: [hole({ id: 'h1', par: 3 })],
        holeScores: [hs({ id: 'a', hole_id: 'h1', score: 2, gir: true })],
        shots: [
          shot({ hole_score_id: 'a', shot_number: 1, lie_type: 'tee', distance_to_target: 150 }),
          shot({ hole_score_id: 'a', shot_number: 2, lie_type: 'green' }),
        ],
      }),
    )
    expect(plan.roundPatch).toMatchObject({
      sg_off_tee: null, sg_approach: null, sg_around_green: null, sg_putting: null, sg_total: null,
    })
    expect(plan.sgRows).toEqual([
      { id: 'a', round_id: 'r', hole_id: 'h1', score: 2, sg_off_tee: null, sg_approach: null, sg_around_green: null, sg_putting: null },
    ])
  })

  it('per-hole SG: a category with no valued shot on that hole is null, even when the round counts it', () => {
    // Two par 3s at handicap 15.
    // Hole 1: 150 yd tee shot to 10 ft, two putts.
    //   1: 3.95 − 1.65 − 1 = 1.30 (approach) · 2: 1.65 − 1.10 − 1 = −0.45 · 3: 1.10 − 1 = 0.10 → putting −0.35
    //   around green: no shot on this hole → null (the round counts it from hole 2).
    // Hole 2: 150 yd tee shot to 10 yd off the green, chipped in.
    //   1: 3.95 − 2.73 − 1 = 0.22 (approach) · 2: 2.73 − 1 = 1.73 (around green); putting → null.
    // Off the tee: no shot anywhere → null on both holes and the round.
    // Round: approach 1.52, around green 1.73, putting −0.35, total 2.90.
    const plan = finishRoundPlan(
      input({
        holes: [hole({ id: 'h1', par: 3 }), hole({ id: 'h2', number: 2, par: 3 })],
        holeScores: [hs({ id: 'a', hole_id: 'h1', score: 3 }), hs({ id: 'b', hole_id: 'h2', score: 2 })],
        shots: [
          shot({ hole_score_id: 'a', shot_number: 1, lie_type: 'tee', distance_to_target: 150 }),
          shot({ hole_score_id: 'a', shot_number: 2, lie_type: 'green', putt_distance_ft: 10 }),
          shot({ hole_score_id: 'a', shot_number: 3, lie_type: 'green', putt_distance_ft: 3 }),
          shot({ hole_score_id: 'b', shot_number: 1, lie_type: 'tee', distance_to_target: 150 }),
          shot({ hole_score_id: 'b', shot_number: 2, lie_type: 'rough', distance_to_target: 10 }),
        ],
      }),
    )
    expect(plan.sgRows).toEqual([
      { id: 'a', round_id: 'r', hole_id: 'h1', score: 3, sg_off_tee: null, sg_approach: 1.3, sg_around_green: null, sg_putting: -0.35 },
      { id: 'b', round_id: 'r', hole_id: 'h2', score: 2, sg_off_tee: null, sg_approach: 0.22, sg_around_green: 1.73, sg_putting: null },
    ])
    expect(plan.roundPatch).toMatchObject({
      sg_off_tee: null, sg_approach: 1.52, sg_around_green: 1.73, sg_putting: -0.35, sg_total: 2.9,
    })
  })

  it('fairways count only the par 4/5 holes played (score 0 = not played)', () => {
    // 3 par 4s; hole 1 scored 4 with the fairway hit, holes 2 and 3 not played.
    // Before: fairways 1 of 3. Now 1 of 1.
    const plan = finishRoundPlan(
      input({
        holes: [hole({ id: 'h1', number: 1 }), hole({ id: 'h2', number: 2 }), hole({ id: 'h3', number: 3 })],
        holeScores: [
          hs({ id: 'a', hole_id: 'h1', score: 4, fairway_hit: true }),
          hs({ id: 'b', hole_id: 'h2', score: 0 }),
          hs({ id: 'c', hole_id: 'h3', score: 0 }),
        ],
      }),
    )
    expect(plan.roundPatch).toMatchObject({ total_score: 4, fairways_hit: 1, fairways_total: 1 })
  })
})

// Owner 2026-11-11 (option A): fairways and GIR count only the holes where they
// were recorded (after the fill-in from shots); a blank is not a miss.
describe('finishRoundPlan: recorded fairways and GIR', () => {
  const threeFours = [hole({ id: 'h1', number: 1 }), hole({ id: 'h2', number: 2 }), hole({ id: 'h3', number: 3 })]

  it('nothing recorded: fairways and GIR are null, not 0 of n', () => {
    const plan = finishRoundPlan(
      input({
        holes: threeFours,
        holeScores: [
          hs({ id: 'a', hole_id: 'h1', score: 4 }),
          hs({ id: 'b', hole_id: 'h2', score: 5 }),
          hs({ id: 'c', hole_id: 'h3', score: 4 }),
        ],
      }),
    )
    expect(plan.roundPatch).toMatchObject({ fairways_hit: null, fairways_total: null, gir: null })
  })

  it('partly recorded: fairway on 2 of 3 played (1 hit) → 1 of 2; GIR on 2 of 3 (1 hit) → 1', () => {
    const plan = finishRoundPlan(
      input({
        holes: threeFours,
        holeScores: [
          hs({ id: 'a', hole_id: 'h1', score: 4, fairway_hit: true, gir: true }),
          hs({ id: 'b', hole_id: 'h2', score: 5, fairway_hit: false }),
          hs({ id: 'c', hole_id: 'h3', score: 4, gir: false }),
        ],
      }),
    )
    expect(plan.roundPatch).toMatchObject({ fairways_hit: 1, fairways_total: 2, gir: 1 })
  })

  it('GIR recorded but never hit stores 0, not null', () => {
    const plan = finishRoundPlan(
      input({ holes: threeFours, holeScores: [hs({ id: 'a', hole_id: 'h1', score: 5, gir: false })] }),
    )
    expect(plan.roundPatch.gir).toBe(0)
  })

  it('a shots round counts fully: the fill-in records fairway and GIR first', () => {
    // Hole 1 (par 4): tee → fairway 150 → green 10 ft → 3 ft. Fairway: shot 2 starts in
    // the fairway → hit. GIR: first green start shot 3 ≤ 4 − 1 = 3 → hit.
    // Hole 2 (par 4): tee → rough 150 → rough 20 → green. Fairway: shot 2 rough → missed.
    // GIR: first green start shot 4 > 3 → missed. Hole 3 not played.
    // Fairways 1 of 2, GIR 1 (recorded on 2).
    const plan = finishRoundPlan(
      input({
        holes: threeFours,
        holeScores: [
          hs({ id: 'a', hole_id: 'h1', score: 4 }),
          hs({ id: 'b', hole_id: 'h2', score: 5 }),
          hs({ id: 'c', hole_id: 'h3', score: 0 }),
        ],
        shots: [
          shot({ hole_score_id: 'a', shot_number: 1, lie_type: 'tee', distance_to_target: 400 }),
          shot({ hole_score_id: 'a', shot_number: 2, lie_type: 'fairway', distance_to_target: 150 }),
          shot({ hole_score_id: 'a', shot_number: 3, lie_type: 'green', putt_distance_ft: 10 }),
          shot({ hole_score_id: 'a', shot_number: 4, lie_type: 'green', putt_distance_ft: 3 }),
          shot({ hole_score_id: 'b', shot_number: 1, lie_type: 'tee', distance_to_target: 400 }),
          shot({ hole_score_id: 'b', shot_number: 2, lie_type: 'rough', distance_to_target: 150 }),
          shot({ hole_score_id: 'b', shot_number: 3, lie_type: 'rough', distance_to_target: 20 }),
          shot({ hole_score_id: 'b', shot_number: 4, lie_type: 'green', putt_distance_ft: 3 }),
          shot({ hole_score_id: 'b', shot_number: 5, lie_type: 'green', putt_distance_ft: 1 }),
        ],
      }),
    )
    expect(plan.roundPatch).toMatchObject({ fairways_hit: 1, fairways_total: 2, gir: 1 })
  })
})

// Owner rule Q4 (2026-11-09): par = hole_scores.par, else the played tee's
// hole_tees.par, else holes.par (#1456).
describe("finishRoundPlan: the played tee's par", () => {
  const t1 = tee({ id: 't1' })

  it('tee par 5 on a holes.par 4 hole: GIR filled in against 5', () => {
    // Tee → fairway 250 → fairway 100 → green 10 ft → 3 ft, score 5.
    // Fairway: shot 2 starts in the fairway → hit (par 4 or 5).
    // GIR: first green start is shot 4 ≤ 5 − 1 = 4 → hit. (Against holes.par 4: 4 > 3 → missed.)
    const plan = finishRoundPlan(
      input({
        holes: [hole({ id: 'h1', par: 4 })],
        holeScores: [hs({ id: 'a', hole_id: 'h1', score: 5 })],
        shots: [
          shot({ hole_score_id: 'a', shot_number: 1, lie_type: 'tee', distance_to_target: 500 }),
          shot({ hole_score_id: 'a', shot_number: 2, lie_type: 'fairway', distance_to_target: 250 }),
          shot({ hole_score_id: 'a', shot_number: 3, lie_type: 'fairway', distance_to_target: 100 }),
          shot({ hole_score_id: 'a', shot_number: 4, lie_type: 'green', putt_distance_ft: 10 }),
          shot({ hole_score_id: 'a', shot_number: 5, lie_type: 'green', putt_distance_ft: 3 }),
        ],
        tees: [t1],
        holeTees: [holeTee({ hole_id: 'h1', course_tee_id: 't1', par: 5 })],
        courseTeeId: 't1',
      }),
    )
    expect(plan.inferUpserts).toEqual([{ id: 'a', round_id: 'r', hole_id: 'h1', score: 5, fairway_hit: true, gir: true }])
    expect(plan.roundPatch).toMatchObject({ fairways_hit: 1, fairways_total: 1, gir: 1 })
  })

  it('tee par 3 on a holes.par 4 hole: no fairway, the tee shot is approach', () => {
    // Same shots and arithmetic as the hole_scores.par 3 test above, the 3 coming from the tee:
    //   1: 3.95 − 1.65 − 1 = 1.30 (approach) · 2: 1.65 − 1.10 − 1 = −0.45 · 3: 1.10 − 1 = 0.10
    // GIR: green start shot 2 ≤ 3 − 1 = 2 → hit. Fairway: par 3 → null, not counted.
    const plan = finishRoundPlan(
      input({
        holes: [hole({ id: 'h1', par: 4 })],
        holeScores: [hs({ id: 'a', hole_id: 'h1', score: 3, putts: 2 })],
        shots: [
          shot({ hole_score_id: 'a', shot_number: 1, lie_type: 'tee', distance_to_target: 150 }),
          shot({ hole_score_id: 'a', shot_number: 2, lie_type: 'green', putt_distance_ft: 10 }),
          shot({ hole_score_id: 'a', shot_number: 3, lie_type: 'green', putt_distance_ft: 3 }),
        ],
        tees: [t1],
        holeTees: [holeTee({ hole_id: 'h1', course_tee_id: 't1', par: 3 })],
        courseTeeId: 't1',
      }),
    )
    expect(plan.inferUpserts).toEqual([{ id: 'a', round_id: 'r', hole_id: 'h1', score: 3, fairway_hit: null, gir: true }])
    expect(plan.roundPatch).toMatchObject({
      sg_off_tee: null, sg_approach: 1.3, sg_putting: -0.35, sg_total: 0.95,
      fairways_hit: null, fairways_total: null, gir: 1,
    })
  })

  it('hole_scores.par beats the tee par', () => {
    // holes.par 5, tee par 3, round override 4 → played as a par 4.
    // Tee → fairway 150 → green 10 ft → 3 ft, score 4.
    // Fairway: shot 2 in the fairway → hit (par 3 would leave it null).
    // GIR: green start shot 3 ≤ 4 − 1 = 3 → hit (par 3: 3 > 2 → missed).
    const plan = finishRoundPlan(
      input({
        holes: [hole({ id: 'h1', par: 5 })],
        holeScores: [hs({ id: 'a', hole_id: 'h1', score: 4, par: 4 })],
        shots: [
          shot({ hole_score_id: 'a', shot_number: 1, lie_type: 'tee', distance_to_target: 400 }),
          shot({ hole_score_id: 'a', shot_number: 2, lie_type: 'fairway', distance_to_target: 150 }),
          shot({ hole_score_id: 'a', shot_number: 3, lie_type: 'green', putt_distance_ft: 10 }),
          shot({ hole_score_id: 'a', shot_number: 4, lie_type: 'green', putt_distance_ft: 3 }),
        ],
        tees: [t1],
        holeTees: [holeTee({ hole_id: 'h1', course_tee_id: 't1', par: 3 })],
        courseTeeId: 't1',
      }),
    )
    expect(plan.inferUpserts).toEqual([{ id: 'a', round_id: 'r', hole_id: 'h1', score: 4, fairway_hit: true, gir: true }])
  })

  it("another tee's rows, or no tee on the round: holes.par", () => {
    // Recorded fairway on a holes.par 4 hole counts 1 of 1; a leaked par 3 would leave it uncounted.
    const base = {
      holes: [hole({ id: 'h1', par: 4 })],
      holeScores: [hs({ id: 'a', hole_id: 'h1', score: 4, fairway_hit: true })],
      tees: [t1, tee({ id: 't2', tee_color: 'blue' })],
      holeTees: [holeTee({ hole_id: 'h1', course_tee_id: 't2', par: 3 })],
    }
    const otherTee = finishRoundPlan(input({ ...base, courseTeeId: 't1' }))
    const noTee = finishRoundPlan(input(base))
    expect(otherTee.roundPatch).toMatchObject({ fairways_hit: 1, fairways_total: 1 })
    expect(noTee.roundPatch).toMatchObject({ fairways_hit: 1, fairways_total: 1 })
  })

  it('differential: net double bogey and course handicap use the tee par', () => {
    // 18 par 4s, rating 71, slope 113; the tee makes hole 18 (SI 18) a par 5: par 73.
    // Handicap 9. Course handicap = round(9·113/113 + (71 − 73)) = 7: SI 1–7 get 1, SI 8–18 get 0.
    // Holes 1–17 score 5 (all under cap). Hole 18 scores 9, cap 5 + 2 + 0 = 7.
    // Adjusted 17·5 + 7 = 92. Differential (92 − 71)·113/113 = 21.
    // (On holes.par alone: CH 8, hole 18 cap 6, adjusted 91, differential 20.)
    const holes = Array.from({ length: 18 }, (_, i) => hole({ id: `h${i + 1}`, number: i + 1, stroke_index: i + 1 }))
    const holeScores = holes.map((h, i) => hs({ id: `s${i + 1}`, hole_id: h.id, score: i === 17 ? 9 : 5 }))
    const plan = finishRoundPlan(
      input({
        holes,
        holeScores,
        tees: [tee({ id: 't1', course_rating: 71, slope_rating: 113 })],
        holeTees: [holeTee({ hole_id: 'h18', course_tee_id: 't1', par: 5 })],
        courseTeeId: 't1',
        roundHoleCount: 18,
        handicap: 9,
      }),
    )
    expect(plan.differential).toBe(21)
    expect(plan.roundPatch).toMatchObject({ total_score: 94, score_differential: 21 })
  })

  it("differential: net double bogey allocates strokes by the tee's stroke index", () => {
    // 18 par 4s, rating 72, slope 113. Handicap 1 → course handicap 1: one stroke, on the SI-1 hole.
    // holes.stroke_index: h1 = 1 … h18 = 18. The tee swaps them: h1 = 18, h18 = 1.
    // Hole 1 scores 8, holes 2–18 score 4.
    // Tee SI: h1 gets no stroke, cap 4 + 2 = 6. Adjusted 6 + 17·4 = 74. Differential (74 − 72)·113/113 = 2.
    // (With holes.stroke_index, h1 gets the stroke, cap 7: adjusted 75, differential 3.)
    const holes = Array.from({ length: 18 }, (_, i) => hole({ id: `h${i + 1}`, number: i + 1, stroke_index: i + 1 }))
    const holeScores = holes.map((h, i) => hs({ id: `s${i + 1}`, hole_id: h.id, score: i === 0 ? 8 : 4 }))
    const plan = finishRoundPlan(
      input({
        holes,
        holeScores,
        tees: [tee({ id: 't1', course_rating: 72, slope_rating: 113 })],
        holeTees: [
          holeTee({ hole_id: 'h1', course_tee_id: 't1', stroke_index: 18 }),
          holeTee({ hole_id: 'h18', course_tee_id: 't1', stroke_index: 1 }),
        ],
        courseTeeId: 't1',
        roundHoleCount: 18,
        handicap: 1,
      }),
    )
    expect(plan.differential).toBe(2)
  })
})

describe("finishRoundPlan: the round's stroke index (#1821)", () => {
  it("hole_scores.stroke_index beats the tee's and the hole's", () => {
    const holes = [hole({ id: 'h1', stroke_index: 7 }), hole({ id: 'h2', number: 2, stroke_index: 8 })]
    const played = holesAsPlayed(
      holes,
      [hs({ id: 'a', hole_id: 'h1', stroke_index: 11 }), hs({ id: 'b', hole_id: 'h2' })],
      [holeTee({ hole_id: 'h1', course_tee_id: 't1', stroke_index: 3 }), holeTee({ hole_id: 'h2', course_tee_id: 't1', stroke_index: 4 })],
    )
    expect(played.map((h) => h.stroke_index)).toEqual([11, 4])
  })

  it('ranks the blow-up hole by the card the player entered', () => {
    // 18 par 4s, no stroke index on the course; rated tee 72.0 / 113, index 15 → CH 15.
    // Hole 1 scores 10, the rest 4 (gross 78). Holes ranked 1..15 get a stroke.
    //   Hole 1 = SI 1: cap 4 + 2 + 1 = 7 → adjusted 7 + 68 = 75 → differential 3.
    //   Hole 1 = SI 18: cap 6 → adjusted 74 → differential 2.
    const holes = Array.from({ length: 18 }, (_, i) => hole({ id: `h${i + 1}`, number: i + 1 }))
    const differential = (hardest: boolean) => {
      const si = (i: number) => (hardest ? i + 1 : 18 - i)
      const holeScores = holes.map((h, i) => hs({ id: `s${i + 1}`, hole_id: h.id, score: i === 0 ? 10 : 4, stroke_index: si(i) }))
      return finishRoundPlan(
        input({
          holes,
          holeScores,
          tees: [tee({ id: 't1', course_rating: 72, slope_rating: 113 })],
          courseTeeId: 't1',
          roundHoleCount: 18,
          handicap: 15,
        }),
      ).differential
    }
    expect(differential(true)).toBe(3)
    expect(differential(false)).toBe(2)
  })
})

describe('roundSGPatch', () => {
  it('a category with valued shots summing to 0 stays 0; one with none is null', () => {
    const patch = roundSGPatch({
      round: { offTee: 0, approach: 0.004, aroundGreen: 0, putting: 0, total: 0.004 },
      counted: { offTee: true, approach: true, aroundGreen: false, putting: false },
    })
    expect(patch).toEqual({ sg_off_tee: 0, sg_approach: 0, sg_around_green: null, sg_putting: null, sg_total: 0 })
  })
})

describe('shouldAskForReview', () => {
  it('waits for the third ended round', () => {
    expect(shouldAskForReview({ endedRounds: 0, alreadyAsked: false })).toBe(false)
    expect(shouldAskForReview({ endedRounds: 2, alreadyAsked: false })).toBe(false)
    expect(shouldAskForReview({ endedRounds: 3, alreadyAsked: false })).toBe(true)
  })

  it('asks a player who already had more rounds on their next end', () => {
    expect(shouldAskForReview({ endedRounds: 12, alreadyAsked: false })).toBe(true)
  })

  it('never asks twice', () => {
    expect(shouldAskForReview({ endedRounds: 3, alreadyAsked: true })).toBe(false)
    expect(shouldAskForReview({ endedRounds: 40, alreadyAsked: true })).toBe(false)
  })
})

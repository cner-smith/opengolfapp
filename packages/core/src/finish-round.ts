import type { Database } from '@oga/supabase'
import { adjustedScore, calculateDifferential } from './handicap'
import { resolveCourseTee, resolveHole } from './hole-tees'
import { inferHoleStats } from './holeInference'
import { handicapHoleCount, obCount, playedRowsForDifferential } from './round'
import { computeRoundSG, type RoundSGResult, type SGCategoryKey } from './sg'
import type { SGBreakdown } from './types'

type HoleRow = Database['public']['Tables']['holes']['Row']
type HoleScoreRow = Database['public']['Tables']['hole_scores']['Row']
type ShotRow = Database['public']['Tables']['shots']['Row']
type CourseTeeRow = Database['public']['Tables']['course_tees']['Row']
type HoleTeeRow = Database['public']['Tables']['hole_tees']['Row']

// What finishing a round writes, worked out from what was read. Web and mobile
// both fetch, call finishRoundPlan, then write inferUpserts → sgRows →
// roundPatch (+ completed_at) and recompute the handicap index.

export interface HoleStatUpsert {
  id: string
  round_id: string
  hole_id: string
  score: number
  fairway_hit: boolean | null
  gir: boolean | null
}

export interface HoleSGUpsert {
  id: string
  round_id: string
  hole_id: string
  score: number
  sg_off_tee: number | null
  sg_approach: number | null
  sg_around_green: number | null
  sg_putting: number | null
}

export interface SGCategoryColumns {
  sg_off_tee: number | null
  sg_approach: number | null
  sg_around_green: number | null
  sg_putting: number | null
}

export interface RoundSGPatch extends SGCategoryColumns {
  sg_total: number | null
}

export interface RoundFinishPatch extends RoundSGPatch {
  total_score: number | null
  total_putts: number | null
  fairways_hit: number | null
  fairways_total: number | null
  gir: number | null
  course_tee_id: string | null
  score_differential: number | null
}

export interface FinishRoundInput {
  holes: HoleRow[]
  /** The round's hole_scores rows, without the nested holes() join. */
  holeScores: HoleScoreRow[]
  shots: ShotRow[]
  tees: CourseTeeRow[]
  /** The course's hole_tees rows (any tee); the finish keeps the round tee's. */
  holeTees: HoleTeeRow[]
  courseTeeId: string | null | undefined
  teeColor: string | null | undefined
  /** rounds.hole_count. */
  roundHoleCount: number | null | undefined
  handicap: number
}

export interface FinishRoundPlan {
  inferUpserts: HoleStatUpsert[]
  sgRows: HoleSGUpsert[]
  /** Everything the finish stamps on the round except completed_at. */
  roundPatch: RoundFinishPatch
  differential: number | null
}

export function finishRoundPlan(input: FinishRoundInput): FinishRoundPlan {
  const tee = resolveCourseTee(input.tees, input.courseTeeId, input.teeColor)
  const teeRows = tee ? input.holeTees.filter((ht) => ht.course_tee_id === tee.id) : []
  const holes = holesAsPlayed(input.holes, input.holeScores, teeRows)
  const repaired = repairStampedZeros(input.holeScores, input.shots)
  const { holeScores, upserts } = inferHoleStatUpserts(repaired, holes, input.shots)
  const result = computeRoundSG({ holes, holeScores, shots: input.shots, handicap: input.handicap })
  const differential = roundDifferential({
    tee,
    roundHoleCount: input.roundHoleCount,
    holes,
    holeScores,
    handicap: input.handicap,
  })
  return {
    inferUpserts: upserts,
    sgRows: holeSGRows(result, holeScores),
    roundPatch: {
      ...roundSGPatch(result),
      // null when no scores were entered: total_score is the score, not a
      // lifecycle flag (completed_at is), so a scoreless round stays out of
      // score averages.
      total_score: result.totals.totalScore || null,
      total_putts: result.totals.totalPutts || null,
      fairways_hit: result.totals.fairwaysTotal > 0 ? result.totals.fairwaysHit : null,
      fairways_total: result.totals.fairwaysTotal || null,
      gir: result.totals.girTotal > 0 ? result.totals.gir : null,
      // Stamp the resolved tee so later reads skip the colour fallback.
      course_tee_id: tee?.id ?? input.courseTeeId ?? null,
      score_differential: differential,
    },
    differential,
  }
}

// Each hole's par and stroke index as played, for everything stamped at the
// finish: par = the round's hole_scores.par (#710) over the played tee's
// hole_tees.par over holes.par (owner rule Q4, resolveHole; #1456); stroke
// index = the round's hole_scores.stroke_index (#1821) over the played tee's
// hole_tees.stroke_index over holes.stroke_index (#1463). `teeRows` are the
// played tee's hole_tees rows only.
export function holesAsPlayed(
  holes: HoleRow[],
  holeScores: HoleScoreRow[],
  teeRows: HoleTeeRow[],
): HoleRow[] {
  const scoreByHole = new Map(holeScores.map((hs) => [hs.hole_id, hs]))
  const teeRowByHole = new Map(teeRows.map((ht) => [ht.hole_id, ht]))
  return holes.map((h) => {
    const hs = scoreByHole.get(h.id)
    const { par, strokeIndex } = resolveHole(h, teeRowByHole.get(h.id), { par: hs?.par, stroke_index: hs?.stroke_index })
    return par !== h.par || strokeIndex !== h.stroke_index ? { ...h, par, stroke_index: strokeIndex } : h
  })
}

// Stale stamped zeros (#711): round creation pre-inserts every hole with score
// 0 and live play writes the score online only, so an offline stretch loses it
// while the shots sync later. Live stamping defines score = struck rows +
// stroke-and-distance penalties (#839), so a score-0 hole with shots gets
// exactly what the online write would have stored.
export function repairStampedZeros(holeScores: HoleScoreRow[], shots: ShotRow[]): HoleScoreRow[] {
  return holeScores.map((hs) => {
    if (hs.score !== 0) return hs
    const own = shots.filter((s) => s.hole_score_id === hs.id)
    return own.length > 0 ? { ...hs, score: own.length + obCount(own) } : hs
  })
}

// Fairway and GIR from the shots wherever the player left them unset (live
// mode never writes them per shot). holedOut when the log accounts for every
// stroke, penalty strokes included, so an off-green hole-out counts GIR (#669)
// and an OB hole can still read as holed (#839). Returns the patched rows and
// the rows that changed, carrying round_id/hole_id/score so the upsert's
// insert path meets the NOT NULL columns.
export function inferHoleStatUpserts(
  holeScores: HoleScoreRow[],
  holes: HoleRow[],
  shots: ShotRow[],
): { holeScores: HoleScoreRow[]; upserts: HoleStatUpsert[] } {
  const holesById = new Map(holes.map((h) => [h.id, h]))
  const upserts: HoleStatUpsert[] = []
  const patched = holeScores.map((hs) => {
    const hole = holesById.get(hs.hole_id)
    if (!hole) return hs
    const own = shots.filter((s) => s.hole_score_id === hs.id)
    const holedOut = own.length + obCount(own) === hs.score
    const inferred = inferHoleStats(
      own.map((s) => ({ shot_number: s.shot_number, lie_type: s.lie_type, ob: s.ob })),
      hole.par,
      holedOut,
    )
    const fairway_hit = hs.fairway_hit ?? inferred.fairway
    const gir = hs.gir ?? inferred.gir
    if (fairway_hit === hs.fairway_hit && gir === hs.gir) return hs
    upserts.push({ id: hs.id, round_id: hs.round_id, hole_id: hs.hole_id, score: hs.score, fairway_hit, gir })
    return { ...hs, fairway_hit, gir }
  })
  return { holeScores: patched, upserts }
}

// WHS score differential from the net-double-bogey-adjusted gross, or null:
// no rated tee (most crawled courses), or not a complete 18-hole round
// (#711, #727; see playedRowsForDifferential).
// A 9 never gets one (#1883). WHS (2024 Rule 5.1b) rates a 9-hole score with
// the 9-hole Course and Slope Rating and adds an expected 9-hole differential
// from the player's index. OGA can do neither: course_tees doesn't say whether
// its rating is for 9 or 18 holes (a 9-hole course with an 18-hole 62.5 gave a
// beginner -17.3), and the expected-score formula isn't published. A wrong
// differential moves the index, so a 9 stays out of it.
export function roundDifferential(args: {
  tee: CourseTeeRow | null
  roundHoleCount: number | null | undefined
  holes: HoleRow[]
  holeScores: HoleScoreRow[]
  handicap: number
}): number | null {
  const { tee, holes, holeScores } = args
  if (!tee || tee.course_rating == null || tee.slope_rating == null || tee.slope_rating <= 0) return null
  const holesById = new Map(holes.map((h) => [h.id, h]))
  const rows = holeScores.flatMap((hs) => {
    const h = holesById.get(hs.hole_id)
    return h ? [{ score: hs.score, par: h.par, strokeIndex: h.stroke_index }] : []
  })
  const holeCount = handicapHoleCount(
    args.roundHoleCount,
    holes.filter((h) => !h.loop_of).map((h) => h.number),
  )
  const played = holeCount === 18 ? playedRowsForDifferential(rows, holeCount) : null
  if (!played) return null
  const adjusted = adjustedScore(played, args.handicap, {
    courseRating: tee.course_rating,
    slopeRating: tee.slope_rating,
  })
  return round2(calculateDifferential(adjusted, tee.course_rating, tee.slope_rating))
}

// The round's stored SG. A category with no valued shot this round is null, a
// gap, never 0 (owner rule, 2026-11-09, #1436); sg_total sums the categories
// that have shots and is null when none do.
export function roundSGPatch(result: Pick<RoundSGResult, 'round' | 'counted'>): RoundSGPatch {
  const { round, counted } = result
  const any = counted.offTee || counted.approach || counted.aroundGreen || counted.putting
  return { ...sgCategoryColumns(round, counted), sg_total: any ? round2(round.total) : null }
}

// The four stored SG columns, rounded to the cent; null where no shot was
// valued in that category (#1436 for the round, #1450 for each hole).
export function sgCategoryColumns(
  sg: SGBreakdown,
  counted: Record<SGCategoryKey, boolean>,
): SGCategoryColumns {
  const value = (k: SGCategoryKey) => (counted[k] ? round2(sg[k]) : null)
  return {
    sg_off_tee: value('offTee'),
    sg_approach: value('approach'),
    sg_around_green: value('aroundGreen'),
    sg_putting: value('putting'),
  }
}

function holeSGRows(result: RoundSGResult, holeScores: HoleScoreRow[]): HoleSGUpsert[] {
  const byId = new Map(holeScores.map((hs) => [hs.id, hs]))
  return Object.entries(result.perHoleScore).flatMap(([id, sg]) => {
    const hs = byId.get(id)
    const counted = result.perHoleCounted[id]
    if (!hs || !counted) return []
    return [
      { id, round_id: hs.round_id, hole_id: hs.hole_id, score: hs.score, ...sgCategoryColumns(sg, counted) },
    ]
  })
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

// The store review sheet (owner 2026-12-04): once, after the player's third
// ended round. Players who already have more when the app first ships this
// are asked after their next one.
const REVIEW_AFTER_ENDED_ROUNDS = 3

export function shouldAskForReview({ endedRounds, alreadyAsked }: { endedRounds: number; alreadyAsked: boolean }): boolean {
  return !alreadyAsked && endedRounds >= REVIEW_AFTER_ENDED_ROUNDS
}

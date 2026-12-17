import { calculateRoundSG, perShotSG } from './sg-calculator'
import type { ShotWithContext } from './sg-calculator'
import type { ShotCategory } from './constants'
import type { SGBreakdown, Shot } from './types'
import type { Database } from '@oga/supabase'

type HoleRow = Database['public']['Tables']['holes']['Row']
type HoleScoreRow = Database['public']['Tables']['hole_scores']['Row']
type ShotRow = Database['public']['Tables']['shots']['Row']

export interface RoundSGResult {
  round: SGBreakdown
  perHoleScore: Record<string, SGBreakdown>
  /** True where at least one shot this round was valued in that category. */
  counted: Record<SGCategoryKey, boolean>
  /** The same, per hole score id (only holes with shots). */
  perHoleCounted: Record<string, Record<SGCategoryKey, boolean>>
  totals: {
    totalScore: number
    totalPutts: number
    /** Fairways and GIR count only played holes where they were recorded
     *  (owner, 2026-11-11): a blank is not a miss. */
    fairwaysHit: number
    fairwaysTotal: number
    gir: number
    girTotal: number
  }
}

export type SGCategoryKey = Exclude<keyof SGBreakdown, 'total'>

const CATEGORY_KEY: Record<ShotCategory, SGCategoryKey> = {
  off_tee: 'offTee',
  approach: 'approach',
  around_green: 'aroundGreen',
  putting: 'putting',
}

// DB-string → narrow-union casts. Postgres CHECK constraints (migrations
// 0001 / 0003 / 0009) keep these columns inside their union vocabularies,
// but the regenerated Supabase types surface them as plain `string | null`.
// Issue #209 tracks promoting these CHECKs to real Postgres enums so the
// regen produces narrow types directly.
export function shotRowToShot(s: ShotRow): Shot {
  return {
    id: s.id,
    holeScoreId: s.hole_score_id,
    userId: s.user_id,
    shotNumber: s.shot_number,
    aimLat: s.aim_lat ?? undefined,
    aimLng: s.aim_lng ?? undefined,
    endLat: s.end_lat ?? undefined,
    endLng: s.end_lng ?? undefined,
    startLat: s.start_lat ?? undefined,
    startLng: s.start_lng ?? undefined,
    distanceToTarget: s.distance_to_target ?? undefined,
    club: (s.club as Shot['club']) ?? undefined,
    lieType: (s.lie_type as Shot['lieType']) ?? undefined,
    lieSlope: (s.lie_slope as Shot['lieSlope']) ?? undefined,
    lieSlopeForward: (s.lie_slope_forward as Shot['lieSlopeForward']) ?? undefined,
    lieSlopeSide: (s.lie_slope_side as Shot['lieSlopeSide']) ?? undefined,
    shotResult: (s.shot_result as Shot['shotResult']) ?? undefined,
    penalty: s.penalty,
    ob: s.ob,
    aimOffsetYards: s.aim_offset_yards ?? undefined,
    breakDirection: (s.break_direction as Shot['breakDirection']) ?? undefined,
    puttResult: (s.putt_result as Shot['puttResult']) ?? undefined,
    puttDistanceFt: s.putt_distance_ft ?? undefined,
    notes: s.notes ?? undefined,
  }
}

// Whether a hole's shot rows account for its score: each row is a stroke, and
// an OB or penalty row adds its penalty stroke (the -1 perShotSG charges it).
// When they fall short, strokes are missing (putts kept only as a count, an
// import, logging skipped) and perShotSG would book the last row as holed
// (#1884). Score 0 is "not played" (no score to check against).
export function shotsCoverScore(
  shots: ReadonlyArray<{ ob: boolean; penalty: boolean }>,
  score: number,
): boolean {
  return score <= 0 || shots.length + shots.filter((s) => s.ob || s.penalty).length >= score
}

export function computeRoundSG(args: {
  holes: HoleRow[]
  holeScores: HoleScoreRow[]
  shots: ShotRow[]
  handicap: number
}): RoundSGResult {
  const { holes, holeScores, shots, handicap } = args
  const holesById = new Map(holes.map((h) => [h.id, h]))
  const perHoleScore: Record<string, SGBreakdown> = {}
  const perHoleCounted: Record<string, Record<SGCategoryKey, boolean>> = {}
  const round: SGBreakdown = {
    offTee: 0,
    approach: 0,
    aroundGreen: 0,
    putting: 0,
    total: 0,
  }
  const counted: Record<SGCategoryKey, boolean> = {
    offTee: false,
    approach: false,
    aroundGreen: false,
    putting: false,
  }

  for (const hs of holeScores) {
    const hole = holesById.get(hs.hole_id)
    if (!hole) continue
    const holeShots = shots
      .filter((s) => s.hole_score_id === hs.id)
      .sort((a, b) => a.shot_number - b.shot_number)
    if (holeShots.length === 0) continue
    // Short of the score: no SG for the hole, a gap rather than a guess
    // (#1436). It stays in the result with nothing counted, so the finish
    // writes nulls over SG stamped before.
    if (!shotsCoverScore(holeShots, hs.score)) {
      perHoleScore[hs.id] = { offTee: 0, approach: 0, aroundGreen: 0, putting: 0, total: 0 }
      perHoleCounted[hs.id] = { offTee: false, approach: false, aroundGreen: false, putting: false }
      continue
    }

    const ctxList: ShotWithContext[] = holeShots.map((s, idx) => ({
      ...shotRowToShot(s),
      par: hole.par,
      isLastShot: idx === holeShots.length - 1,
    }))
    const sg = calculateRoundSG(ctxList, handicap)
    const holeCounted = { offTee: false, approach: false, aroundGreen: false, putting: false }
    for (const shot of perShotSG(ctxList, handicap)) {
      if (!shot) continue
      holeCounted[CATEGORY_KEY[shot.category]] = true
      counted[CATEGORY_KEY[shot.category]] = true
    }
    perHoleScore[hs.id] = sg
    perHoleCounted[hs.id] = holeCounted
    round.offTee += sg.offTee
    round.approach += sg.approach
    round.aroundGreen += sg.aroundGreen
    round.putting += sg.putting
  }
  round.total = round.offTee + round.approach + round.aroundGreen + round.putting

  let totalScore = 0
  let totalPutts = 0
  let fairwaysHit = 0
  let fairwaysTotal = 0
  let gir = 0
  let girTotal = 0
  for (const hs of holeScores) {
    totalScore += hs.score
    totalPutts += hs.putts ?? 0
    // Score 0 = not played: a round ended early counts only its played holes.
    if (hs.score <= 0) continue
    if (hs.gir != null) {
      girTotal += 1
      if (hs.gir) gir += 1
    }
    const hole = holesById.get(hs.hole_id)
    if (hole && hole.par > 3 && hs.fairway_hit != null) {
      fairwaysTotal += 1
      if (hs.fairway_hit) fairwaysHit += 1
    }
  }

  return {
    round,
    perHoleScore,
    counted,
    perHoleCounted,
    totals: { totalScore, totalPutts, fairwaysHit, fairwaysTotal, gir, girTotal },
  }
}

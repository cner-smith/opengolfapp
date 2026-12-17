// Shared post-round map-tap logic. Mobile's aim-point flow needs the
// same buildInitialRows call as the web review sheet — keeping both
// behind one function avoids the inevitable drift.

import { inferShot, type InferredShot, type PlacedShot, type UserBagClub } from './shotInference.ts'
import type {
  Club,
  LieType,
  LieSlope,
  LieSlopeForward,
  LieSlopeSide,
  ShotContact,
  ShotResult,
  ShotShape,
  ShotStartLine,
} from './constants.ts'
import {
  formatClubLabel,
  LIE_TYPE_LABELS,
  PUTT_RESULT_LABELS,
  SHOT_CONTACT_LABELS,
  SHOT_RESULT_LABELS,
  SHOT_SHAPE_LABELS,
  SHOT_START_LINE_LABELS,
} from './constants.ts'
import { FEET_PER_YARD, aimOffsetInchesToYards, formatDistance, formatPuttDistance, haversineYards } from './units.ts'
import { REPLAY_YARDS } from './sg-calculator.ts'
import type {
  BreakDirection,
  BreakDirectionHorizontal,
  BreakDirectionVertical,
  DistanceUnit,
  GreenSpeed,
  LegacyPuttResult,
  PuttDirectionResult,
  PuttDistanceResult,
} from './types.ts'
import {
  combinedBreakDirection,
  combinedPuttResult,
  decombinedBreakDirection,
  shotAxesFromLegacy,
} from './types.ts'
import type { Database } from '@oga/supabase'

type ShotRow = Database['public']['Tables']['shots']['Row']
type ShotInsert = Database['public']['Tables']['shots']['Insert']

export interface PlacedPoint {
  lat: number
  lng: number
}

export interface ReviewedShotRow {
  shotNumber: number
  /** Canonical Club when inferred from the static table; arbitrary
   *  string when picked from a user-bag entry whose club_type isn't in
   *  CLUBS. The downstream `shots.club` column is text so callers don't
   *  need to narrow. */
  club: Club | string
  lieType: LieType
  startLat: number | null
  startLng: number | null
  endLat: number
  endLng: number
  distanceYards: number
  distanceToPin: number
  isLastShot: boolean
  /** Set when the user toggles "Made it ✓" on a putt row.
   *  Stored as putt_result='made' on save. */
  puttMade?: boolean
  /** Distance miss axis — independent of direction. Stored as
   *  putt_distance_result. */
  puttDistanceResult?: PuttDistanceResult
  /** Direction miss axis — independent of distance. Stored as
   *  putt_direction_result. */
  puttDirectionResult?: PuttDirectionResult
  /** Aim/start-line offset in inches from the pin line (negative = left).
   *  Stored as aim_offset_yards (inches / 36). */
  aimOffsetInches?: number
  /** Break slope axis — uphill / flat / downhill. Stored as
   *  break_direction_vertical (+ combined break_direction). */
  breakDirectionVertical?: BreakDirectionVertical
  /** Break line axis — usually derived from the aim offset. Stored as
   *  break_direction_horizontal (+ combined break_direction). */
  breakDirectionHorizontal?: BreakDirectionHorizontal
  /** Slope intensity bucket 0-4 (Flat…Severe). Stored as putt_slope_pct. */
  puttSlopePct?: number
  /** Green speed — slow / medium / fast. Stored as green_speed. */
  greenSpeed?: GreenSpeed
  /** Free-text note on the putt. Stored as notes. */
  notes?: string
  /** Putt length the player chose in the review, in feet (#1109). Stored as
   *  putt_distance_ft over the start → pin distance. */
  puttLengthFt?: number
  /** Legacy single outcome, derived from the axes below + the OB / penalty
   *  flags via legacyShotResult (OB is stamped here as 'ob'). Stored as
   *  shot_result. */
  shotResult?: ShotResult
  /** Result axes (#951). Stored as contact / shape / start_line. */
  contact?: ShotContact | null
  shape?: ShotShape | null
  startLine?: ShotStartLine | null
  /** Penalty stroke on this shot. Stored as penalty. */
  penalty?: boolean
  /** Lie slope, uphill axis (uphill/level/downhill). Stored as lie_slope_forward. */
  lieSlopeForward?: LieSlopeForward
  /** Lie slope, side axis (ball_above/ball_below). Stored as lie_slope_side. */
  lieSlopeSide?: LieSlopeSide
}

// Infer how many holes a course actually has from the hole NUMBERS we
// have rows for. Golf courses are 9 or 18; `course_tees.par` would be the
// authoritative signal but it's ~0% populated in our crawled data, so the
// hole numbers are all we have. Keyed on max (not count) because a course
// can have interior gaps (holes 1–4, 7–18 → still an 18) or start above 1
// (back-nine-only mapping). An empty set means an unmapped course — assume
// 18, the common case. A max ≤ 9 means a 9-hole course; this deliberately
// buckets a front-9-only mapping of an 18 as a 9 (data can't distinguish
// them, and stranding a real 9-hole player on phantom holes 10–18 is the
// worse failure). See #525. Only a guess: a round stores its own count
// (roundHoleCount), which can be any number of holes.
export function inferHoleCount(holeNumbers: number[]): number {
  if (holeNumbers.length === 0) return 18
  return Math.max(...holeNumbers) <= 9 ? 9 : 18
}

// How many holes a round plays: rounds.hole_count, chosen when the round is
// created (#727) — any whole number from 1 to 18 (courses come in 3, 6, 12
// holes too). Rounds from before that column (null) keep the caller's old
// guess. Neither the course's holes rows (they accrete one save at a time on
// web) nor the round's scores (mid-round) can tell the count later on.
export function roundHoleCount(stored: number | null | undefined, fallback: number): number {
  return isRoundHoleCount(stored) ? stored : fallback
}

// rounds.hole_count's range (0064): a course's holes rows stop at hole 18
// (holes.number, 0001), so no round can play a hole past it.
export const MAX_ROUND_HOLES = 18
// The New round keys, beside "Other" (owner's pick, #727).
export const HOLE_COUNT_KEYS = [3, 6, 9, 12, 18] as const

export function isRoundHoleCount(n: number | null | undefined): n is number {
  return n != null && Number.isInteger(n) && n >= 1 && n <= MAX_ROUND_HOLES
}

// A course's hole count from a tee's total par: 36 or less is a 9-hole card.
// No par (no course_tees row, most courses) reads as 18.
export function holeCountFromTeePar(par: number | null | undefined): number {
  return par != null && par <= 36 ? 9 : 18
}

// New round's starting guess when the player hasn't said: a hole past 9 on
// file means 18; else the tee's par; else the holes on file (some = 9, none =
// 18). The player can always change it.
export function guessHoleCount(teePar: number | null | undefined, holeNumbers: number[]): number {
  if (holeNumbers.some((n) => n > 9)) return 18
  return teePar != null ? holeCountFromTeePar(teePar) : inferHoleCount(holeNumbers)
}

// The hole count a round's handicap differential is figured over, or null when
// the round gets none. Only 9- and 18-hole rounds count (owner, #727). A
// stored count that differs from the course's (a 9 played on an 18-hole
// course) gets none either: the tee's rating is for the course's holes.
// Rounds from before rounds.hole_count use the course's count, as before.
export function handicapHoleCount(
  stored: number | null | undefined,
  courseHoleNumbers: number[],
): 9 | 18 | null {
  const course = inferHoleCount(courseHoleNumbers)
  const count = roundHoleCount(stored, course)
  if (count !== course) return null
  return count === 9 || count === 18 ? count : null
}

// Par for a hole whose source has none (an OSM hole way with no `par` tag),
// from its length: under 250 yd → 3, over 470 → 5, else 4 (#912). Crawled
// lengths are tee→pin straight lines, so a dogleg reads short. Store the
// result with par_source 'inferred' so it's never mistaken for a real par.
export function inferParFromYards(yards: number | null | undefined): 3 | 4 | 5 {
  if (yards == null || !(yards > 0)) return 4
  if (yards < 250) return 3
  if (yards > 470) return 5
  return 4
}

// Where a live round picks back up after the app restarts: the hole after the
// last FINISHED one, or the last hole with shots if that's further along. A
// score alone can't mean finished — live mode rewrites a running score on
// every shot, so a hole with one shot already reads as played (#902). Rows
// written before finished_at existed resume on the last hole with shots.
// Clamped to the round's length so a finished 9-hole round doesn't resume on
// a phantom hole 10 (#650): its stored hole_count (#727), else inferred.
export function resumeHoleNumber(
  rows: ReadonlyArray<{ number: number; score: number | null; finished_at: string | null }>,
  holeCount?: number | null,
): number {
  let next = 1
  for (const r of rows) {
    if (r.finished_at) next = Math.max(next, r.number + 1)
    if ((r.score ?? 0) > 0) next = Math.max(next, r.number)
  }
  const count = roundHoleCount(holeCount, inferHoleCount(rows.map((r) => r.number)))
  return Math.min(count, next)
}

// The same pick from hole_scores rows as the phone caches them, keyed by hole
// id (offline reopen, #1850). A row whose hole isn't in the list is left out.
export function resumeHoleFromScores(
  holes: ReadonlyArray<{ id: string; number: number }>,
  scores: ReadonlyArray<{ hole_id: string | null; score: number | null; finished_at: string | null }>,
  holeCount?: number | null,
): number {
  const numberById = new Map(holes.map((h) => [h.id, h.number]))
  const rows = scores.flatMap((s) => {
    const number = s.hole_id != null ? numberById.get(s.hole_id) : undefined
    return number != null ? [{ number, score: s.score, finished_at: s.finished_at }] : []
  })
  return resumeHoleNumber(rows, holeCount)
}

// Sorted hole numbers as prose with consecutive runs collapsed, for copy like
// "Holes 3–17 aren't finished" (#940): [3,4,5] → "3–5", [3,7] → "3 and 7",
// [1,3,4,5,9] → "1, 3–5 and 9".
export function formatHoleList(holes: readonly number[]): string {
  const runs: string[] = []
  for (let i = 0; i < holes.length; ) {
    let j = i
    while (j + 1 < holes.length && holes[j + 1] === holes[j]! + 1) j++
    runs.push(j > i ? `${holes[i]}–${holes[j]}` : `${holes[i]}`)
    i = j + 1
  }
  if (runs.length <= 1) return runs[0] ?? ''
  return `${runs.slice(0, -1).join(', ')} and ${runs[runs.length - 1]}`
}

type HoleScoreForCount = { score: number | null; holes?: { number: number } | null }

// How much of a round was played (#911): holes with a score (> 0, the
// not-played sentinel) against the round's stored hole_count (#727; a 6-hole
// round played through is whole), else its 9 or 18 inferred from its rows'
// hole numbers — mobile pre-creates every row, web creates them as entered.
// Null for a round with no rows (a bare total), which callers count as whole.
export function roundHolesPlayed(
  holeScores: readonly HoleScoreForCount[] | null | undefined,
  holeCount?: number | null,
): { played: number; of: number } | null {
  if (!holeScores?.length) return null
  const inferred = inferHoleCount(holeScores.flatMap((hs) => (hs.holes ? [hs.holes.number] : [])))
  return {
    played: holeScores.filter((hs) => hs.score != null && hs.score > 0).length,
    of: roundHoleCount(holeCount, inferred),
  }
}

// Score, par and to-par over the holes actually played (score > 0; 0 is the
// not-played sentinel). Callers pass each hole's par already resolved by
// resolveHole: the round's override, then the tee played, then the course
// hole. An unplayed hole adds nothing to par either, so a partial round reads
// against the par of the holes it played.
export interface ScoredTotals {
  score: number
  par: number
  toPar: number
  holesPlayed: number
}

export function scoredTotals(
  holes: readonly { score: number | null | undefined; par: number }[],
): ScoredTotals {
  let score = 0
  let par = 0
  let holesPlayed = 0
  for (const h of holes) {
    if (h.score == null || h.score <= 0) continue
    score += h.score
    par += h.par
    holesPlayed++
  }
  return { score, par, toPar: score - par, holesPlayed }
}

// A live scorecard's hole: its score once it's a finished hole (CONTEXT.md),
// else the running shot count live mode rewrites on every shot. Any unfinished
// hole, not just the one being played: a hole left after its tee shot read as
// a 1 and "4 under so far" (#1806). 0 is the pre-created, unplayed row.
export function liveCardScore(
  hs: { score: number | null; finished_at: string | null } | undefined,
): { score: number | null; running: number | null } {
  const raw = hs?.score != null && hs.score > 0 ? hs.score : null
  if (raw == null) return { score: null, running: null }
  return hs?.finished_at ? { score: raw, running: null } : { score: null, running: raw }
}

// Ended early — kept out of round-level stats (avg / best / SG per round),
// whose values only compare across whole rounds.
export function isPartialRound(
  holeScores: readonly HoleScoreForCount[] | null | undefined,
  holeCount?: number | null,
): boolean {
  const c = roundHolesPlayed(holeScores, holeCount)
  return c != null && c.played < c.of
}

// "Last N rounds" runs back to the n-th most recent WHOLE round (#932):
// partials inside the span stay (their holes feed per-hole stats), partials
// past it don't use up a slot. Fewer than n whole rounds = everything.
export function wholeRoundWindow<
  T extends { hole_scores?: readonly HoleScoreForCount[] | null; hole_count?: number | null },
>(
  rounds: readonly T[],
  n: number,
): T[] {
  let whole = 0
  const end = rounds.findIndex((r) => !isPartialRound(r.hole_scores, r.hole_count) && ++whole === n)
  return end === -1 ? [...rounds] : rounds.slice(0, end + 1)
}

// A round with no scored hole (score > 0; a 0 row is a placeholder) started
// more than a day ago — a "Start live round" tap to look around. Hidden from
// the round lists and Home (#1055); within the day it still shows so the
// player can resume it. Measured from created_at: played_at can be backdated.
export function isStaleEmptyRound(
  round: { created_at: string; hole_scores?: readonly { score: number | null }[] | null },
  now: number = Date.now(),
): boolean {
  if (round.hole_scores?.some((hs) => (hs.score ?? 0) > 0)) return false
  return now - Date.parse(round.created_at) > 24 * 60 * 60 * 1000
}

// Finished = marked complete, or carries a score: imported and pre-0029
// rounds have a total but no completed_at.
export function isFinishedRound(r: {
  completed_at: string | null
  total_score: number | null
}): boolean {
  return r.completed_at != null || (r.total_score ?? 0) > 0
}

// A round short of whole, as the round lists print it (#1623, #1731): the
// strokes on the holes played so far and how many, a measurement rather than a
// made-up total. `note` goes on the date line: an Ended round says where it
// stopped; one not yet ended is still in progress. Null for a whole round.
export interface PartialRoundScore {
  strokes: number
  thru: number
  ended: boolean
  note: string
}

export function partialRoundScore(round: {
  hole_scores?: readonly HoleScoreForCount[] | null
  hole_count?: number | null
  completed_at?: string | null
}): PartialRoundScore | null {
  const c = roundHolesPlayed(round.hole_scores, round.hole_count)
  if (!c || c.played >= c.of) return null
  const strokes = round.hole_scores!.reduce((s, hs) => s + (hs.score != null && hs.score > 0 ? hs.score : 0), 0)
  const ended = round.completed_at != null
  return { strokes, thru: c.played, ended, note: ended ? `ended after ${c.played}` : 'in progress' }
}

// Penalty strokes on a hole, derived from the rows themselves — a stroke-
// and-distance OB has no shot row of its own, so a hole's score is
// "struck rows + obCount(rows)". Counts ROWS, not a boolean test: a hole
// with two OBs adds two strokes. Reads two fields because callers pass two
// row shapes and neither has both — raw `shots` rows carry the `ob`
// boolean but no camelCase `shotResult`, while `ReviewedShotRow` carries
// `shotResult` and has no `ob` field at all. A row carrying both (once a
// later task writes both representations on the same row) must still
// count once, hence `||` not addition.
export function obCount(
  rows: ReadonlyArray<{ ob?: boolean | null; shotResult?: string | null }>,
): number {
  return rows.reduce((n, r) => (r.ob || r.shotResult === 'ob' ? n + 1 : n), 0)
}

// Gate for computing a WHS-style score differential: only a fully-played
// round qualifies. Returns the played (score > 0) rows when they cover every
// hole of the round, else null — a partial round must produce NO differential,
// because adjustedScore adds 0 strokes per unplayed hole and yields an
// impossible negative value that then dominates the last-20 handicap
// recompute (#711). Score 0 is the "not played" sentinel on both platforms.
// Implicit contract: callers pass holeCount = handicapHoleCount(round's
// hole_count, course hole numbers) and skip the differential when it's null,
// and both materialization paths (mobile round creation's gap-fill, web's
// ensureRealHole) create holes rows up to that same inferred count — if
// a materialization path ever changes, this gate fails CLOSED (differential
// stays null on a fully-played round) rather than corrupting the index.
export function playedRowsForDifferential<T extends { score: number }>(
  holeRows: T[],
  holeCount: number,
): T[] | null {
  const played = holeRows.filter((r) => r.score > 0)
  return played.length === holeCount ? played : null
}

// Single source of truth for putt classification: a shot is a putt exactly
// when its lie is the green. A putter played from off the green (Texas wedge)
// is a normal shot — yards, SG around-green — matching what the save paths
// write (#691; club used to be an OR term, which made reads disagree with
// writes). Feeds putt counts, the putt-only persisted columns, and SG putting,
// so every surface must agree. Distance to the pin must NOT factor in — a
// near-green chip isn't a putt, and unmapped rows read distanceToPin 0 (#660).
// Takes the raw field (not a shaped row) so camelCase ReviewedShotRow and
// snake_case DB rows share it.
export function isPuttShot(lieType: string | null | undefined): boolean {
  return lieType === 'green'
}

// Entry-surface classification for the end-of-hole review: show the PUTT UI
// only when the player putted (green lie AND the putter). This deliberately
// differs from isPuttShot (lie-only): the rare "on the green but chipped/bladed
// a wedge" shot keeps a normal club + result. Its inverse, a Texas wedge off
// the green (putter, non-green lie), also stays a normal shot. #691/#732.
export function isPuttEntry(
  lieType: string | null | undefined,
  club: string | null | undefined,
): boolean {
  return lieType === 'green' && club === 'putter'
}

// Structural subset of a snake_case shots row that the shot-summary
// formatters read — web and mobile pass their own DB Row types.
export interface ShotSummaryFields {
  distance_to_target: number | null
  shot_result: string | null
  start_lat: number | null
  start_lng: number | null
  putt_distance_ft: number | null
  putt_result: string | null
  putt_distance_result: string | null
  putt_direction_result: string | null
  /** #951 axes. Optional so pre-0057 row shapes still type-check. */
  contact?: string | null
  shape?: string | null
  start_line?: string | null
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** A putt row's saved length in feet: putt_distance_ft, else the legacy
 *  distance_to_target older putts kept it in. */
export function savedPuttFt(
  shot: Pick<ShotSummaryFields, 'putt_distance_ft' | 'distance_to_target'>,
): number | null {
  return shot.putt_distance_ft ?? shot.distance_to_target ?? null
}

// One-line putt summary parts — unit-aware distance + result, e.g.
// ["4 ft", "Made"] or ["12 ft", "Short Left"]. A long miss reads "Past", as
// the miss keys say (#1873); the stored value stays 'long'. The miss is derived
// axes-first (putt_distance_result / putt_direction_result are the canonical
// columns; legacy combined putt_result is the back-compat fallback) so web
// and mobile can't drift on derivation again (#601). Callers join with ' · '
// and pick their own empty-state text.
export function summarizePuttParts(
  shot: ShotSummaryFields,
  unit: DistanceUnit,
): string[] {
  const feet = savedPuttFt(shot)
  const distance = feet != null ? formatPuttDistance(feet, unit) : null
  let result: string | null
  if (shot.putt_result === 'made') {
    result = 'Made'
  } else {
    const miss = [shot.putt_distance_result === 'long' ? 'past' : shot.putt_distance_result, shot.putt_direction_result]
      .filter((v): v is string => Boolean(v))
      .map(cap)
      .join(' ')
    result =
      miss ||
      (shot.putt_result === 'long'
        ? 'Past'
        : shot.putt_result
        ? PUTT_RESULT_LABELS[
            shot.putt_result as keyof typeof PUTT_RESULT_LABELS
          ] ?? shot.putt_result
        : null)
  }
  return [distance, result].filter((v): v is string => Boolean(v))
}

// Non-putt summary parts — distance + full result label, e.g.
// ["152 yd", "Solid"]. distance_to_target falls back to the haversine to the
// next shot's start (end of shot N IS the start of shot N+1) so rows saved
// without a pin distance still read a yardage.
export function summarizeShotParts(
  shot: ShotSummaryFields,
  next: ShotSummaryFields | null | undefined,
  unit: DistanceUnit,
): string[] {
  let yards = shot.distance_to_target
  if (
    yards == null &&
    shot.start_lat != null &&
    shot.start_lng != null &&
    next?.start_lat != null &&
    next?.start_lng != null
  ) {
    yards = Math.round(
      haversineYards(shot.start_lat, shot.start_lng, next.start_lat, next.start_lng),
    )
  }
  const distance = yards != null ? formatDistance(yards, unit) : null
  // The axes when any is set (a shape alone has no legacy value), else the
  // legacy single result.
  const axes = [
    shot.contact && SHOT_CONTACT_LABELS[shot.contact as ShotContact],
    shot.shape && SHOT_SHAPE_LABELS[shot.shape as ShotShape],
    shot.start_line && SHOT_START_LINE_LABELS[shot.start_line as ShotStartLine],
  ].filter((v): v is string => Boolean(v))
  const result = axes.length
    ? axes.join(' · ')
    : shot.shot_result
      ? SHOT_RESULT_LABELS[shot.shot_result as ShotResult] ?? shot.shot_result
      : null
  return [distance, result].filter((v): v is string => Boolean(v))
}

// One-line summary of the selected shot for the round map's shot stepper
// (§19.5), e.g. ["Putt", "12 ft", "Made"] or ["7i", "fairway", "152 yd to
// the pin", "Solid"]. "to the pin" only when the yardage IS
// distance_to_target; the fallback measures to the next shot's start.
export function summarizeShotStep(
  shot: ShotSummaryFields & { club: string | null; lie_type: string | null },
  next: ShotSummaryFields | null | undefined,
  unit: DistanceUnit,
): string[] {
  if (isPuttShot(shot.lie_type)) return ['Putt', ...summarizePuttParts(shot, unit)]
  const [distance] = summarizeShotParts({ ...shot, shot_result: null }, next, unit)
  return [
    shot.club ? formatClubLabel({ club_type: shot.club }) : null,
    shot.lie_type ? LIE_TYPE_LABELS[shot.lie_type as LieType]?.toLowerCase() ?? null : null,
    distance && shot.distance_to_target != null ? `${distance} to the pin` : distance,
    shot.shot_result ? SHOT_RESULT_LABELS[shot.shot_result as ShotResult] ?? shot.shot_result : null,
  ].filter((v): v is string => Boolean(v))
}

export function buildInitialRows(
  points: PlacedPoint[],
  par: number,
  pinLat: number,
  pinLng: number,
  userBag?: readonly UserBagClub[],
): ReviewedShotRow[] {
  const total = points.length
  const rows: ReviewedShotRow[] = []
  points.forEach((p, idx) => {
    const isLast = idx === total - 1
    // End of shot N is the next marker. The final shot ends at the pin
    // (the player holed it; the "Made it" toggle below lets them say
    // otherwise but the on-map ending stays at the cup either way).
    const next = isLast
      ? { lat: pinLat, lng: pinLng }
      : points[idx + 1]!
    const placed: PlacedShot = {
      shotNumber: idx + 1,
      startLat: p.lat,
      startLng: p.lng,
      endLat: next.lat,
      endLng: next.lng,
      pinLat,
      pinLng,
      totalShotsOnHole: total,
      par,
      userBag,
    }
    const inferred: InferredShot = inferShot(placed)
    rows.push({
      shotNumber: idx + 1,
      club: inferred.suggestedClub,
      lieType: inferred.suggestedLieType,
      startLat: p.lat,
      startLng: p.lng,
      endLat: next.lat,
      endLng: next.lng,
      distanceYards: inferred.distanceYards,
      distanceToPin: inferred.distanceToPin,
      isLastShot: inferred.isLastShot,
      // Default the last-putt to "made" because the player completed the
      // hole — they almost always did make it. They can toggle off if not.
      puttMade:
        inferred.isLastShot && inferred.suggestedLieType === 'green'
          ? true
          : undefined,
    })
  })
  return rows
}

// A replay after an OB or a penalty (stroke and distance) is played from that
// shot's spot, so it keeps that shot's lie. buildInitialRows infers lie from
// distance and shot number, which reads a re-tee as rough (#1098). Run after
// the OB / penalty flags are on the rows, and again on the next row when the
// review sheet flags a shot; same 10 yd test SG uses (#1094).
export function withReplayLies<R extends ReviewedShotRow>(rows: R[]): R[] {
  const out: R[] = []
  for (const row of rows) {
    const prev = out[out.length - 1]
    const replay =
      prev &&
      (prev.shotResult === 'ob' || prev.penalty) &&
      prev.startLat != null &&
      prev.startLng != null &&
      row.startLat != null &&
      row.startLng != null &&
      haversineYards(prev.startLat, prev.startLng, row.startLat, row.startLng) <= REPLAY_YARDS
    out.push(replay ? { ...row, lieType: prev.lieType } : row)
  }
  return out
}

// The end-of-hole review's Score / Putts / Penalties tickers, which become the
// hole_scores values on save. Both review sheets (web and mobile) keep them
// in step with the rows through these. A stroke-and-distance OB and a Penalty
// key stroke have no row of their own, so each is worth one stroke on Score
// and Penalties beside its shot's row (#839, #1039); Putts counts green-lie
// rows (isPuttShot). The player can set any ticker by hand, so edits move
// them by transitions (a re-picked value is a no-op), never by recount.
export interface ReviewTally {
  score: number
  putts: number
  penalties: number
}

export type ReviewTallyRow = Pick<ReviewedShotRow, 'lieType' | 'shotResult' | 'penalty'>

// Seeds from OB only, not the Penalty flag: no review opens on rows that
// already carry a stored penalty today (a saved hole can't be re-reviewed,
// #1042).
export function seedReviewTally(rows: readonly ReviewTallyRow[]): ReviewTally {
  const obs = obCount(rows)
  return {
    score: rows.length + obs,
    putts: rows.filter((r) => isPuttShot(r.lieType)).length,
    penalties: obs,
  }
}

// Steps apply one at a time, each floored at 0, in the order the sheets
// always applied them (OB, then penalty), so a hand-set 0 behaves as before.
export function applyReviewRowEdit(
  tally: ReviewTally,
  before: ReviewTallyRow,
  after: ReviewTallyRow,
): ReviewTally {
  const ob = Number(after.shotResult === 'ob') - Number(before.shotResult === 'ob')
  const pen = Number(!!after.penalty) - Number(!!before.penalty)
  const putt = Number(isPuttShot(after.lieType)) - Number(isPuttShot(before.lieType))
  return {
    score: floorAdd(floorAdd(tally.score, ob), pen),
    putts: floorAdd(tally.putts, putt),
    penalties: floorAdd(floorAdd(tally.penalties, ob), pen),
  }
}

// Matches what the delete_shot RPC re-tallies server-side: the row's stroke,
// plus its OB and Penalty strokes, plus a putt for a green-lie row.
export function applyReviewRowDelete(tally: ReviewTally, row: ReviewTallyRow): ReviewTally {
  const penaltyStrokes = Number(row.shotResult === 'ob') + Number(!!row.penalty)
  return {
    score: floorAdd(tally.score, -1 - penaltyStrokes),
    putts: floorAdd(tally.putts, -Number(isPuttShot(row.lieType))),
    penalties: floorAdd(tally.penalties, -penaltyStrokes),
  }
}

function floorAdd(n: number, delta: number): number {
  return Math.max(0, n + delta)
}

// Puts an edited row in place. When the edit newly flags the row OB or
// penalty, the next row is re-checked as its replay, which keeps this row's
// lie (#1098). The seed runs withReplayLies over the whole hole; this is the
// same test for a flag set in the review. Nothing re-pairs ends: a row's end
// is the next row's start by construction (ADR 0001) and no review control
// moves a start. A control that does must re-pair the previous row's end.
export function reviewRowsAfterEdit<R extends ReviewedShotRow>(
  rows: readonly R[],
  idx: number,
  next: R,
): R[] {
  const before = rows[idx]
  const penalized =
    (next.shotResult === 'ob' && before?.shotResult !== 'ob') ||
    (!!next.penalty && !before?.penalty)
  const out = rows.slice()
  out[idx] = next
  const following = out[idx + 1]
  if (penalized && following) out[idx + 1] = withReplayLies([next, following])[1]!
  return out
}

// The `shots` columns the end-of-hole review owns. Derived from the insert
// type, not hand-written: both save paths spread this into their payload, a
// spread is exempt from excess-property checks, so this type is the only thing
// tying the keys to real columns. Required (not a bare Pick) makes a caller
// key that collides with a spread key a compile error.
export type ReviewedShotFields = Required<
  Pick<
    ShotInsert,
    | 'shot_number'
    | 'start_lat'
    | 'start_lng'
    | 'end_lat'
    | 'end_lng'
    | 'distance_to_target'
    | 'club'
    | 'lie_type'
    | 'lie_slope'
    | 'lie_slope_forward'
    | 'lie_slope_side'
    | 'shot_result'
    | 'contact'
    | 'shape'
    | 'start_line'
    | 'penalty'
    | 'ob'
    | 'putt_distance_ft'
    | 'putt_result'
    | 'putt_distance_result'
    | 'putt_direction_result'
    | 'putt_slope_pct'
    | 'green_speed'
    | 'break_direction'
    | 'break_direction_vertical'
    | 'break_direction_horizontal'
    | 'aim_offset_yards'
    | 'notes'
  >
>

// A reviewed putt's putt length in feet, or null when unknown. Shown by the
// review sheet and stored by reviewedRowToShotFields, so the two can't differ.
// The putt length is the distance FROM THE HOLE (start → pin), which is what
// putting SG reads — not how far it rolled (start → next start), #1092. A
// length the player chose in the review wins (#1109): GPS can't tell putts a
// few feet apart. distanceToPin 0 is the review's "no pin known": with nothing
// chosen the length is unknown, so none rather than a 0 ft putt (SG then skips
// it). Over 999 ft (333 yd) is a mis-marked point, not a putt: capped on the
// ROUNDED feet. (Until migration 0060 the column was numeric(4,1) and 1000
// failed the whole insert; now it's a sanity bound, not an overflow guard.)
export function reviewedPuttLengthFt(row: Pick<ReviewedShotRow, 'puttLengthFt' | 'distanceToPin'>): number | null {
  const feet = row.puttLengthFt ?? (row.distanceToPin > 0 ? Math.round(row.distanceToPin * FEET_PER_YARD) : null)
  return feet != null && feet <= 999 ? feet : null
}

// How far reviewed shot `index` went (start → finish), or null when unknown.
// The review builds rows from shot starts only: the last shot's finish is
// never recorded, just taken to be the pin. So its "distance" is only its
// distance to the pin (shown beside it anyway), and wrong when Finish hole
// came before the hole's later shots were marked (#1848).
export function reviewedShotYards(rows: readonly Pick<ReviewedShotRow, 'distanceYards'>[], index: number): number | null {
  return index === rows.length - 1 ? null : rows[index]!.distanceYards
}

// One reviewed row → its `shots` columns, shared by the web and mobile review
// saves (#798). Ids, the hole score, the user and the aim stay with the caller.
export function reviewedRowToShotFields(
  row: ReviewedShotRow,
  storedPenalty: boolean | null | undefined,
): ReviewedShotFields {
  // isPuttEntry (green lie AND putter), not green-lie-alone: a wedge played
  // from the green keeps its club result, a Texas wedge stays a full shot.
  const isPutt = isPuttEntry(row.lieType, row.club)
  return {
    shot_number: row.shotNumber,
    start_lat: row.startLat,
    start_lng: row.startLng,
    end_lat: row.endLat,
    end_lng: row.endLng,
    distance_to_target: isPutt ? null : Math.round(row.distanceToPin),
    club: row.club,
    lie_type: row.lieType,
    lie_slope: null,
    lie_slope_forward: isPutt ? null : row.lieSlopeForward ?? null,
    lie_slope_side: isPutt ? null : row.lieSlopeSide ?? null,
    shot_result: isPutt ? null : row.shotResult ?? null,
    contact: isPutt ? null : row.contact ?? null,
    shape: isPutt ? null : row.shape ?? null,
    start_line: isPutt ? null : row.startLine ?? null,
    // The row's own value when set, else the stored value the caller passes
    // (a sheet that doesn't edit the flag must not clear it), else false.
    penalty: row.penalty ?? storedPenalty ?? false,
    // A putt cannot be out of bounds: sg-calculator's OB branch runs ahead of
    // holed-out, so ob=true on a made putt would book −2 putting (#839).
    // The row is authoritative — no stored-flag fallback: a fallback would
    // keep ob=true after the player cleared it in the sheet, with no way to
    // clear it from there.
    ob: isPutt ? false : row.shotResult === 'ob',
    putt_distance_ft: isPutt ? reviewedPuttLengthFt(row) : null,
    // Legacy combined column, rebuilt from the axes for back-compat readers.
    putt_result: isPutt
      ? combinedPuttResult({
          made: row.puttMade,
          distance: row.puttDistanceResult ?? null,
          direction: row.puttDirectionResult ?? null,
        })
      : null,
    putt_distance_result:
      !isPutt || row.puttMade ? null : row.puttDistanceResult ?? null,
    putt_direction_result:
      !isPutt || row.puttMade ? null : row.puttDirectionResult ?? null,
    // The green read (slope, speed, break, aim offset) is stored whether the
    // putt was made or missed.
    putt_slope_pct: isPutt ? row.puttSlopePct ?? null : null,
    green_speed: isPutt ? row.greenSpeed ?? null : null,
    break_direction: isPutt
      ? combinedBreakDirection({
          vertical: row.breakDirectionVertical,
          horizontal: row.breakDirectionHorizontal,
        })
      : null,
    break_direction_vertical: isPutt ? row.breakDirectionVertical ?? null : null,
    break_direction_horizontal: isPutt ? row.breakDirectionHorizontal ?? null : null,
    aim_offset_yards:
      isPutt && row.aimOffsetInches != null ? aimOffsetInchesToYards(row.aimOffsetInches) : null,
    notes: row.notes ?? null,
  }
}

// What a live round already stored for a shot before the end-of-hole review.
export interface CapturedShot {
  club: string | null
  lie_type: string | null
  putt_result: string | null
  /** The putt length the round saved. Optional: offline caches written before it was read lack it. */
  putt_distance_ft?: number | null
}

// buildInitialRows guesses club and lie from distance alone, and only calls a
// shot a putt within 15 yd of the pin. Where the live round stored the
// player's own answer it wins — today that is a putt logged with "On the
// green": putter, green lie, whether it dropped and its saved length. The
// saved length is the review's chosen length, so the sheet shows it and Save
// keeps it instead of writing the start → pin distance over it (#1481). The
// live round stores nothing else about a putt (no miss direction, no green
// read), so there is nothing more to carry. Without this a putt over 45 ft
// came back as a wedge and the review save overwrote it (#1038). `captured`
// is aligned to `rows` by index.
export function applyCapturedShots(
  rows: ReviewedShotRow[],
  captured: ReadonlyArray<CapturedShot | undefined>,
): ReviewedShotRow[] {
  return rows.map((row, i) => {
    const c = captured[i]
    if (!c || (c.club == null && c.lie_type == null)) return row
    const next: ReviewedShotRow = {
      ...row,
      club: c.club ?? row.club,
      lieType: (c.lie_type as LieType | null) ?? row.lieType,
    }
    // The stored result, not the "last putt was holed" guess.
    if (isPuttEntry(next.lieType, next.club)) {
      next.puttMade = c.putt_result === 'made' ? true : undefined
      if (c.putt_distance_ft != null) next.puttLengthFt = c.putt_distance_ft
    }
    return next
  })
}

// 'ball_above' → 'Ball above'. Not named slopeLabel: mobile's patterns screen
// keeps a private slopeLabel that does not capitalise.
export function lieSlopeLabel(v: string): string {
  return cap(v.replace(/_/g, ' '))
}

// Move legacy lie_slope (single-axis) onto the new forward + side axes
// so post-split editors can still display pre-split rows. Returns
// undefined for both axes when the legacy value is null/unknown.
export function legacySlopeToAxes(
  legacy: 'level' | 'uphill' | 'downhill' | 'ball_above' | 'ball_below' | null,
): {
  forward?: 'uphill' | 'level' | 'downhill'
  side?: 'ball_above' | 'ball_below'
} {
  if (legacy === 'uphill' || legacy === 'level' || legacy === 'downhill') {
    return { forward: legacy }
  }
  if (legacy === 'ball_above' || legacy === 'ball_below') {
    return { side: legacy }
  }
  return {}
}

export interface DraftShot {
  id?: string
  shotNumber: number
  club?: Club
  lieType?: LieType
  lieSlopeForward?: LieSlopeForward
  lieSlopeSide?: LieSlopeSide
  shotResult?: ShotResult
  /** Result axes (#951) + flags. Rows from before 0057 fall back to the
   *  legacy value's axes. */
  contact?: ShotContact | null
  shape?: ShotShape | null
  startLine?: ShotStartLine | null
  penalty?: boolean
  ob?: boolean
  distanceToTarget?: number
  puttDistanceFt?: number
  puttMade?: boolean
  puttDistanceResult?: PuttDistanceResult
  puttDirectionResult?: PuttDirectionResult
  puttSlopePct?: number
  greenSpeed?: GreenSpeed
  /** @deprecated Use {@link DraftShot.breakDirectionVertical} and
   *  {@link DraftShot.breakDirectionHorizontal}. Computed from the two
   *  axes for back-compat with consumers (web `PuttFormFields`,
   *  `GreenDiagram`) that still read this single-axis field. */
  breakDirection?: Exclude<BreakDirection, 'left' | 'right'>
  breakDirectionVertical?: BreakDirectionVertical
  breakDirectionHorizontal?: BreakDirectionHorizontal
  aimOffsetInches?: number
  notes?: string
}

// DB-string → narrow-union casts. Postgres CHECK constraints (migrations
// 0001 / 0003 / 0005 / 0006 / 0007 / 0009) keep the columns inside their
// union vocabularies, but the regenerated Supabase types surface them as
// plain `string | null`. Issue #209 tracks promoting these CHECKs to real
// Postgres enums so the regen produces narrow types directly.
export function shotRowToDraft(s: ShotRow): DraftShot {
  let shotResult: ShotResult | undefined = (s.shot_result as ShotResult | null) ?? undefined
  if (!shotResult && s.ob) shotResult = 'ob'
  else if (!shotResult && s.penalty) shotResult = 'penalty'
  const axes =
    s.contact || s.shape || s.start_line
      ? {
          contact: s.contact as ShotContact | null,
          shape: s.shape as ShotShape | null,
          startLine: s.start_line as ShotStartLine | null,
        }
      : shotAxesFromLegacy(s.shot_result)
  const legacy = legacySlopeToAxes(s.lie_slope as LieSlope | null)
  const puttResult = s.putt_result as LegacyPuttResult | null
  const breakAxes = decombinedBreakDirection(s.break_direction as BreakDirection | null)
  return {
    id: s.id,
    shotNumber: s.shot_number,
    club: (s.club as Club | null) ?? undefined,
    lieType: (s.lie_type as LieType | null) ?? undefined,
    lieSlopeForward: (s.lie_slope_forward as LieSlopeForward | null) ?? legacy.forward,
    lieSlopeSide: (s.lie_slope_side as LieSlopeSide | null) ?? legacy.side,
    shotResult,
    ...axes,
    penalty: s.penalty || s.shot_result === 'penalty',
    ob: s.ob || s.shot_result === 'ob',
    distanceToTarget: s.distance_to_target ?? undefined,
    puttDistanceFt: s.putt_distance_ft ?? undefined,
    puttMade: puttResult === 'made' ? true : undefined,
    puttDistanceResult:
      ((s.putt_distance_result as PuttDistanceResult | null) ?? undefined) ??
      (puttResult === 'short'
        ? 'short'
        : puttResult === 'long'
          ? 'long'
          : undefined),
    puttDirectionResult:
      ((s.putt_direction_result as PuttDirectionResult | null) ?? undefined) ??
      (puttResult === 'missed_left'
        ? 'left'
        : puttResult === 'missed_right'
          ? 'right'
          : undefined),
    puttSlopePct: s.putt_slope_pct ?? undefined,
    greenSpeed: (s.green_speed as GreenSpeed | null) ?? undefined,
    breakDirection: mapBreakDirection(s.break_direction),
    breakDirectionVertical:
      (s.break_direction_vertical as BreakDirectionVertical | null) ??
      breakAxes.vertical ??
      undefined,
    breakDirectionHorizontal:
      (s.break_direction_horizontal as BreakDirectionHorizontal | null) ??
      breakAxes.horizontal ??
      undefined,
    aimOffsetInches:
      s.aim_offset_yards != null ? Math.round(s.aim_offset_yards * 36) : 0,
    notes: s.notes ?? undefined,
  }
}

function mapBreakDirection(
  v: ShotRow['break_direction'],
): DraftShot['breakDirection'] {
  if (
    v === 'left_to_right' ||
    v === 'right_to_left' ||
    v === 'uphill' ||
    v === 'downhill' ||
    v === 'straight'
  ) {
    return v
  }
  // Legacy left/right values map onto the new break-from→to vocabulary.
  if (v === 'left') return 'right_to_left'
  if (v === 'right') return 'left_to_right'
  return 'straight'
}

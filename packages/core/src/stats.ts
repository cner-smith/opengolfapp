import { getShotCategory, perShotSG } from './sg-calculator'
import { shotRowToShot, shotsCoverScore } from './sg'
import { NEAR_GREEN_YARDS } from './constants'
import type { LieSlopeForward, LieSlopeSide, LieType, ShotCategory, ShotResult } from './constants'
import { isFinishedRound, isPuttShot } from './round'
import { isWholeRound, roundSGPer18, sgPer18, wholeRoundLength, type WholeRoundLength } from './whole-round'
import { bestRound, type BestRound } from './round-lists'
import { FEET_PER_YARD, METERS_TO_YARDS, YARDS_TO_METERS, haversineYards, toRadians } from './units'
import { RESULT_QUALITY } from './types'
import type { DistanceUnit } from './types'
import type { Database } from '@oga/supabase'
export * from './sg-breakdown'

type RoundRow = Database['public']['Tables']['rounds']['Row']
type HoleRow = Database['public']['Tables']['holes']['Row']
type HoleScoreRow = Database['public']['Tables']['hole_scores']['Row']
type ShotRow = Database['public']['Tables']['shots']['Row']

export interface DetailedHoleScore extends HoleScoreRow {
  holes?: HoleRow | null
  shots?: ShotRow[] | null
}

export interface DetailedRound extends RoundRow {
  hole_scores?: DetailedHoleScore[] | null
  courses?: { name: string | null } | null
}

// ---------------------------------------------------------------------------
// Geo helpers
// ---------------------------------------------------------------------------

export function getProximityYards(
  shotEndLat: number,
  shotEndLng: number,
  holeScore: { pin_lat?: number | null; pin_lng?: number | null },
  hole: { pin_lat?: number | null; pin_lng?: number | null },
): number | null {
  const pinLat = holeScore.pin_lat ?? hole.pin_lat
  const pinLng = holeScore.pin_lng ?? hole.pin_lng
  if (pinLat == null || pinLng == null) return null
  return haversineYards(shotEndLat, shotEndLng, pinLat, pinLng)
}

// Lateral miss: signed perpendicular distance from end → aim line, in yards.
// Uses a flat-earth projection — fine for the < ~300 yd shots we care about.
function lateralMissYards(shot: {
  startLat: number
  startLng: number
  aimLat: number
  aimLng: number
  endLat: number
  endLng: number
}): number {
  const M_PER_DEG_LAT = 111320
  const refLat = toRadians(shot.startLat)
  const M_PER_DEG_LNG = 111320 * Math.cos(refLat)
  const ax = (shot.aimLng - shot.startLng) * M_PER_DEG_LNG
  const ay = (shot.aimLat - shot.startLat) * M_PER_DEG_LAT
  const ex = (shot.endLng - shot.startLng) * M_PER_DEG_LNG
  const ey = (shot.endLat - shot.startLat) * M_PER_DEG_LAT
  const aimLen = Math.hypot(ax, ay)
  if (aimLen === 0) return 0
  // Cross product magnitude / |aim| = perpendicular distance (meters).
  const lateralMeters = Math.abs(ax * ey - ay * ex) / aimLen
  return lateralMeters * METERS_TO_YARDS
}

// ---------------------------------------------------------------------------
// Shape helpers
// ---------------------------------------------------------------------------

interface FlatHoleScore {
  hs: HoleScoreRow
  hole: HoleRow
  shots: ShotRow[]
}

function flatten(rounds: DetailedRound[]): FlatHoleScore[] {
  const out: FlatHoleScore[] = []
  for (const r of rounds) {
    for (const hs of countedHoles(r)) {
      if (!hs.holes) continue
      out.push({
        hs,
        hole: hs.holes,
        shots: (hs.shots ?? []).slice().sort((a, b) => a.shot_number - b.shot_number),
      })
    }
  }
  return out
}

// Every hole_scores row exists from round start with score 0; 0 means not
// played (same sentinel as playedRowsForDifferential). Counting those rows
// made each unplayed par 4 an eagle (#910).
function isPlayed(hs: { score: number | null }): boolean {
  return hs.score != null && hs.score > 0
}

// Only finished holes count (CONTEXT.md "Finished hole"). A live round
// rewrites a running score on every shot, so a hole still being played read as
// played: a one-shot par 4 was an eagle and its last shot "holed". Until the
// round ends, a hole counts once the end-of-hole review closed it.
function countedHoles(r: DetailedRound): DetailedHoleScore[] {
  const all = r.hole_scores ?? []
  return isFinishedRound(r) ? all : all.filter((hs) => hs.finished_at != null)
}

function pct(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null
  return (numerator / denominator) * 100
}

// ---------------------------------------------------------------------------
// Section 1: Strokes Gained
// ---------------------------------------------------------------------------

export interface SGAverages {
  offTee: number | null
  approach: number | null
  aroundGreen: number | null
  putting: number | null
}

// Round-level numbers (avg score, best/worst, SG per 18 holes) only compare
// across whole rounds, 9s and 18s (#1926); a short round stays out of them
// (#911, #1907). Its holes still feed the per-hole stats.
function wholeRounds(rounds: DetailedRound[]): DetailedRound[] {
  return rounds.filter(isWholeRound)
}

// Each category per 18 holes (sgPer18): a 9-hole round counts as half a round.

export function sgAverages(rounds: DetailedRound[]): SGAverages {
  const keys: Array<['sg_off_tee' | 'sg_approach' | 'sg_around_green' | 'sg_putting', keyof SGAverages]> = [
    ['sg_off_tee', 'offTee'],
    ['sg_approach', 'approach'],
    ['sg_around_green', 'aroundGreen'],
    ['sg_putting', 'putting'],
  ]
  const out: SGAverages = { offTee: null, approach: null, aroundGreen: null, putting: null }
  const whole = wholeRounds(rounds)
  for (const [col, label] of keys) out[label] = sgPer18(whole, (r) => r[col])
  return out
}

export interface SGStandout {
  key: keyof SGAverages
  value: number
}

export interface SGStandouts {
  /** Lowest-scoring category with data — the biggest leak when negative. */
  weakest: SGStandout | null
  /** Highest-scoring category with data — a strength when positive. */
  strongest: SGStandout | null
}

// weakest and strongest are the same entry when only one category has
// data, and both null when none do. Sign is left to the caller. #522
export function sgStandouts(sg: SGAverages): SGStandouts {
  const entries = (
    [
      ['offTee', sg.offTee],
      ['approach', sg.approach],
      ['aroundGreen', sg.aroundGreen],
      ['putting', sg.putting],
    ] as const
  ).filter((e): e is [keyof SGAverages, number] => e[1] != null)
  if (entries.length === 0) return { weakest: null, strongest: null }
  let weakest = entries[0]!
  let strongest = entries[0]!
  for (const e of entries) {
    if (e[1] < weakest[1]) weakest = e
    if (e[1] > strongest[1]) strongest = e
  }
  return {
    weakest: { key: weakest[0], value: weakest[1] },
    strongest: { key: strongest[0], value: strongest[1] },
  }
}

// null = the round has no value in that category: a gap in the line, never a
// 0 (owner ruling, 2026-11-09).
export interface SGTrendPoint {
  /** The round, so a chart reading can open it. */
  id: string
  date: string
  offTee: number | null
  approach: number | null
  aroundGreen: number | null
  putting: number | null
}

// Oldest to newest, on the 18-hole scale of the averages beside it (a 9's
// doubled, #1926). A round with no SG at all is not a point.
export function sgTrend(rounds: DetailedRound[]): SGTrendPoint[] {
  return wholeRounds(rounds)
    .reverse()
    .filter((r) => r.sg_total != null)
    .map((r) => ({
      id: r.id,
      date: r.played_at,
      offTee: roundSGPer18(r, r.sg_off_tee),
      approach: roundSGPer18(r, r.sg_approach),
      aroundGreen: roundSGPer18(r, r.sg_around_green),
      putting: roundSGPer18(r, r.sg_putting),
    }))
}

// Bands start at NEAR_GREEN_YARDS (nearer is around the green) so every
// approach lands in one and the bands add up to the approach total.
const APPROACH_BANDS = [
  { key: 'b30_50', label: '30–50 yd', min: NEAR_GREEN_YARDS, max: 50 },
  { key: 'b50_100', label: '50–100 yd', min: 50, max: 100 },
  { key: 'b100_150', label: '100–150 yd', min: 100, max: 150 },
  { key: 'b150_200', label: '150–200 yd', min: 150, max: 200 },
  { key: 'b200_plus', label: '200+ yd', min: 200, max: Infinity },
] as const

export interface ApproachBandStat {
  key: string
  /** @deprecated yards-only label retained for back-compat. The UI should
   *  format the label from minYards/maxYards using the user's unit prefs. */
  label: string
  minYards: number
  maxYards: number
  avgSg: number | null
  shots: number
}

// Lower bound is numeric-only and upper carries the unit so the range reads
// as one phrase ("50–100 yd"), not two ("50 yd – 100 yd").
export function formatBandLabel(
  band: ApproachBandStat,
  unit: DistanceUnit,
  toDisplay: (yards: number, decimals?: number) => string,
): string {
  if (!Number.isFinite(band.maxYards)) {
    return `${toDisplay(band.minYards)}+`
  }
  const upper = toDisplay(band.maxYards)
  const lowerNumeric = unit === 'meters'
    ? (band.minYards * YARDS_TO_METERS).toFixed(0)
    : band.minYards.toFixed(0)
  return `${lowerNumeric}–${upper}`
}

// Per-shot SG for approach shots, bucketed by start distance to target.
// Falls back to expected-strokes interpolation using the user's handicap.
export function approachByDistance(
  rounds: DetailedRound[],
  handicap: number,
): ApproachBandStat[] {
  const buckets: Record<string, { sgSum: number; n: number }> = {}
  for (const band of APPROACH_BANDS) buckets[band.key] = { sgSum: 0, n: 0 }

  for (const { hs, hole, shots } of flatten(rounds)) {
    // The round engine's per-shot SG, so this chart can't drift from it
    // (#668, #839, #1094), and its skip of a hole short of its score (#1884).
    if (!shotsCoverScore(shots, hs.score)) continue
    const perShot = perShotSG(
      shots.map((s, idx) => ({
        ...shotRowToShot(s),
        par: hole.par,
        isLastShot: idx === shots.length - 1,
      })),
      handicap,
    )
    shots.forEach((s, i) => {
      const shot = perShot[i]
      if (!shot || shot.category !== 'approach' || s.distance_to_target == null) return
      const band = APPROACH_BANDS.find(
        (b) => s.distance_to_target! >= b.min && s.distance_to_target! < b.max,
      )
      if (!band) return
      buckets[band.key]!.sgSum += shot.sg
      buckets[band.key]!.n += 1
    })
  }

  return APPROACH_BANDS.map((b) => ({
    key: b.key,
    label: b.label,
    minYards: b.min,
    maxYards: b.max,
    avgSg: buckets[b.key]!.n > 0 ? buckets[b.key]!.sgSum / buckets[b.key]!.n : null,
    shots: buckets[b.key]!.n,
  }))
}

// ---------------------------------------------------------------------------
// Section 2: Scoring
// ---------------------------------------------------------------------------

export interface ScoringStats {
  avgScore: number | null
  avgPar3: number | null
  avgPar4: number | null
  avgPar5: number | null
  front9Avg: number | null
  back9Avg: number | null
  bestRound: number | null
  worstRound: number | null
  /** The 9-hole rounds' own numbers, null when there are none (#1926). The
   *  ones above are 18-hole rounds only: a 45 never joins 90s. */
  nine: { avgScore: number; bestRound: number; rounds: number } | null
}

// Whole rounds' totals of one length; 0 = the past-round logger's "no score
// yet" sentinel (#910).
function totalScoresOf(rounds: DetailedRound[], length: WholeRoundLength): number[] {
  return rounds.flatMap((r) => (r.total_score != null && r.total_score > 0 && wholeRoundLength(r) === length ? [r.total_score] : []))
}

export function scoringStats(rounds: DetailedRound[]): ScoringStats {
  const totalScores = totalScoresOf(rounds, 18)
  const nineScores = totalScoresOf(rounds, 9)
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
  const avgScore = totalScores.length ? mean(totalScores) : null

  const byPar: Record<3 | 4 | 5, number[]> = { 3: [], 4: [], 5: [] }
  const front: number[] = []
  const back: number[] = []
  for (const { hs, hole } of flatten(rounds)) {
    if (!isPlayed(hs)) continue
    if (hole.par === 3 || hole.par === 4 || hole.par === 5) {
      byPar[hole.par as 3 | 4 | 5].push(hs.score)
    }
    if (hole.number >= 1 && hole.number <= 9) front.push(hs.score)
    else if (hole.number >= 10 && hole.number <= 18) back.push(hs.score)
  }

  const avg = (xs: number[]): number | null =>
    xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null

  return {
    avgScore,
    avgPar3: avg(byPar[3]),
    avgPar4: avg(byPar[4]),
    avgPar5: avg(byPar[5]),
    front9Avg: avg(front),
    back9Avg: avg(back),
    bestRound: totalScores.length ? Math.min(...totalScores) : null,
    worstRound: totalScores.length ? Math.max(...totalScores) : null,
    nine: nineScores.length
      ? { avgScore: mean(nineScores), bestRound: Math.min(...nineScores), rounds: nineScores.length }
      : null,
  }
}

export interface ScoringDistributionSlice {
  key: 'eagleOrBetter' | 'birdie' | 'par' | 'bogey' | 'double' | 'triplePlus'
  label: string
  count: number
  pct: number
  color: string
}

export function scoringDistribution(rounds: DetailedRound[]): {
  slices: ScoringDistributionSlice[]
  total: number
} {
  const counts = {
    eagleOrBetter: 0,
    birdie: 0,
    par: 0,
    bogey: 0,
    double: 0,
    triplePlus: 0,
  }
  let total = 0
  for (const { hs, hole } of flatten(rounds)) {
    if (!isPlayed(hs)) continue
    total += 1
    const d = hs.score - hole.par
    if (d <= -2) counts.eagleOrBetter += 1
    else if (d === -1) counts.birdie += 1
    else if (d === 0) counts.par += 1
    else if (d === 1) counts.bogey += 1
    else if (d === 2) counts.double += 1
    else counts.triplePlus += 1
  }
  const order: Array<{
    key: ScoringDistributionSlice['key']
    label: string
    color: string
  }> = [
    { key: 'eagleOrBetter', label: 'Eagle+', color: '#C9A24E' }, // brass: must differ from birdie's forest
    { key: 'birdie', label: 'Birdie', color: '#1F3D2C' },
    { key: 'par', label: 'Par', color: '#9F9580' },
    { key: 'bogey', label: 'Bogey', color: '#A66A1F' },
    { key: 'double', label: 'Double', color: '#A33A2A' },
    { key: 'triplePlus', label: 'Triple+', color: '#6E2418' },
  ]
  const slices = order.map((o) => ({
    ...o,
    count: counts[o.key],
    pct: total > 0 ? (counts[o.key] / total) * 100 : 0,
  }))
  return { slices, total }
}

// ---------------------------------------------------------------------------
// Section 3: Ball Striking
// ---------------------------------------------------------------------------

export interface BallStrikingStats {
  fairwayPct: number | null
  girPct: number | null
  drivingDistanceAvg: number | null
  drivingSampleSize: number
  proximityAvg: number | null
  proximitySampleRounds: number
}

export function ballStrikingStats(rounds: DetailedRound[]): BallStrikingStats {
  let fwHit = 0
  let fwTotal = 0
  let girHit = 0
  let girKnown = 0
  for (const r of rounds) {
    fwHit += r.fairways_hit ?? 0
    fwTotal += r.fairways_total ?? 0
    // GIR percentage denominates on holes where GIR is actually KNOWN
    // (hole-level gir boolean set). Counting every hole_scores row put
    // gir-null holes — scorecard-only rounds with no shot data — in the
    // denominator as misses, diluting the percentage (#668).
    for (const hs of countedHoles(r)) {
      if (hs.gir == null) continue
      girKnown += 1
      if (hs.gir) girHit += 1
    }
  }

  const driveDistances: number[] = []
  const proximities: number[] = []
  const roundsWithProximity = new Set<string>()

  for (const r of rounds) {
    for (const hs of countedHoles(r)) {
      const hole = hs.holes
      if (!hole) continue
      const shots = (hs.shots ?? [])
        .slice()
        .sort((a, b) => a.shot_number - b.shot_number)
      for (let i = 0; i < shots.length; i++) {
        const s = shots[i]!
        // Driver tee shots — distance from start to end (haversine).
        if (
          s.club === 'driver' &&
          s.lie_type === 'tee' &&
          s.start_lat != null &&
          s.start_lng != null &&
          s.end_lat != null &&
          s.end_lng != null
        ) {
          const d = haversineYards(s.start_lat, s.start_lng, s.end_lat, s.end_lng)
          if (d > 50 && d < 450) driveDistances.push(d)
        }

        // Approach proximity — only "approach" category shots, with end coords
        // and a pin (per-round preferred).
        const category = getShotCategory(
          {
            lieType: (s.lie_type as LieType | null) ?? undefined,
            distanceToTarget: s.distance_to_target ?? undefined,
          },
          hole.par,
          s.shot_number,
        )
        if (
          category === 'approach' &&
          s.distance_to_target != null &&
          s.distance_to_target > NEAR_GREEN_YARDS
        ) {
          // Prefer pin geometry (needs end coords + a pin coordinate).
          let prox: number | null =
            s.end_lat != null && s.end_lng != null
              ? getProximityYards(s.end_lat, s.end_lng, hs, hole)
              : null
          // Fallback when there's no pin — typical on synthetic-hole courses
          // where per-round pins are optional. If the approach was followed
          // by a putt, that putt's length from the hole IS how close the
          // approach finished. putt_distance_ft → yards (3 ft = 1 yd). #575
          if (prox == null) {
            const next = shots[i + 1]
            if (next && isPuttShot(next.lie_type) && next.putt_distance_ft != null) {
              prox = next.putt_distance_ft / FEET_PER_YARD
            }
          }
          if (prox != null && prox < 100) {
            proximities.push(prox)
            roundsWithProximity.add(r.id)
          }
        }
      }
    }
  }

  return {
    fairwayPct: pct(fwHit, fwTotal),
    girPct: girKnown > 0 ? pct(girHit, girKnown) : null,
    drivingDistanceAvg:
      driveDistances.length > 0
        ? driveDistances.reduce((a, b) => a + b, 0) / driveDistances.length
        : null,
    drivingSampleSize: driveDistances.length,
    proximityAvg:
      proximities.length > 0
        ? proximities.reduce((a, b) => a + b, 0) / proximities.length
        : null,
    proximitySampleRounds: roundsWithProximity.size,
  }
}

export interface ClubDistanceStat {
  club: string
  /** Shortest tracked total distance with this club, yards. */
  min: number
  /** Longest tracked total distance with this club, yards. */
  max: number
  /** Mean total distance with this club, yards. */
  avg: number
  /** Number of shots backing the numbers (reliability hint). */
  count: number
}

// Min/max/avg TOTAL distance per club (start → end haversine — total, not
// carry, since we only have ball positions). Putts and greenside shots are
// excluded; a loose 3–450 yd clamp drops GPS-zero placements and wild
// outliers. Sorted longest-first so a bag reads driver → wedges. Takes a flat
// shot list so both the stats page (flattened rounds) and the per-club
// patterns page feed it the same way.
const CLUB_DISTANCE_MIN_YARDS = 3
const CLUB_DISTANCE_MAX_YARDS = 450

export interface ClubDistanceShot {
  club: string | null
  lie_type: string | null
  start_lat: number | null
  start_lng: number | null
  end_lat: number | null
  end_lng: number | null
}

/** One shot's start→finish yards under the Club distances rule (no putts or
 *  green lies, 3–450 yd); null when it doesn't count. Club history reads it too. */
export function clubShotYards(s: ClubDistanceShot): number | null {
  if (!s.club || s.club === 'putter' || s.lie_type === 'green') return null
  if (s.start_lat == null || s.start_lng == null || s.end_lat == null || s.end_lng == null) return null
  const d = haversineYards(s.start_lat, s.start_lng, s.end_lat, s.end_lng)
  return d < CLUB_DISTANCE_MIN_YARDS || d > CLUB_DISTANCE_MAX_YARDS ? null : d
}

export function clubDistanceStats(shots: ClubDistanceShot[]): ClubDistanceStat[] {
  const byClub = new Map<string, number[]>()
  for (const s of shots) {
    const d = clubShotYards(s)
    if (d == null || !s.club) continue
    const arr = byClub.get(s.club)
    if (arr) arr.push(d)
    else byClub.set(s.club, [d])
  }
  const out: ClubDistanceStat[] = []
  for (const [club, ds] of byClub) {
    out.push({
      club,
      min: Math.min(...ds),
      max: Math.max(...ds),
      avg: ds.reduce((a, b) => a + b, 0) / ds.length,
      count: ds.length,
    })
  }
  return out.sort((a, b) => b.avg - a.avg)
}

// ---------------------------------------------------------------------------
// Section 4: Short Game
// ---------------------------------------------------------------------------

export interface ShortGameStats {
  puttsPerRound: number | null
  puttsPerGir: number | null
  threePuttPct: number | null
  upAndDownPct: number | null
  scramblingPct: number | null
  sandSavePct: number | null
  /** Holes putted out by putt count, 1 / 2 / 3+ (#1355); null when none. */
  puttSplit: PuttSplit | null
}

// Share of putted holes (putts logged, 1 or more) by putt count. A chip-in
// (0 putts) and a hole with no putts logged stay out. The shares are whole
// numbers that add to exactly 100 (largest remainder), so three labels never
// read 101.
export interface PuttSplit {
  holes: number
  buckets: { putts: '1' | '2' | '3+'; count: number; pct: number }[]
}

const AROUND_GREEN_LIES = new Set(['sand', 'fringe', 'rough', 'recovery'])

export function shortGameStats(rounds: DetailedRound[]): ShortGameStats {
  // A 9-hole round's putts go on the 18-hole scale, so a nine never reads as
  // a great day beside 18s (#1926); other rounds count as played, as before.
  const puttsTotals = rounds.flatMap((r) =>
    r.total_putts == null ? [] : [(r.total_putts * 18) / (wholeRoundLength(r) ?? 18)],
  )

  let puttsOnGirHoles = 0
  let girHoleCount = 0
  let threePuttHoles = 0
  let totalHoles = 0
  let upDownChances = 0
  let upDownMakes = 0
  let scrambleChances = 0
  let scrambleMakes = 0
  let sandChances = 0
  let sandMakes = 0
  const puttCounts = [0, 0, 0]

  for (const { hs, hole, shots } of flatten(rounds)) {
    if (!isPlayed(hs)) continue
    totalHoles += 1
    if (hs.gir === true) {
      girHoleCount += 1
      puttsOnGirHoles += hs.putts ?? 0
    }
    if ((hs.putts ?? 0) >= 3) threePuttHoles += 1
    if (hs.putts != null && hs.putts >= 1) puttCounts[Math.min(hs.putts, 3) - 1]! += 1
    if (hs.gir === false) {
      upDownChances += 1
      if (hs.score <= hole.par) upDownMakes += 1
    }
    const hadAroundGreen = shots.some((s) =>
      s.lie_type ? AROUND_GREEN_LIES.has(s.lie_type) : false,
    )
    if (hadAroundGreen) {
      scrambleChances += 1
      if (hs.score <= hole.par) scrambleMakes += 1
    }
    const hadSand = shots.some((s) => s.lie_type === 'sand')
    if (hadSand) {
      sandChances += 1
      if (hs.score <= hole.par) sandMakes += 1
    }
  }

  return {
    puttsPerRound: puttsTotals.length
      ? puttsTotals.reduce((a, b) => a + b, 0) / puttsTotals.length
      : null,
    puttsPerGir:
      girHoleCount > 0 ? puttsOnGirHoles / girHoleCount : null,
    threePuttPct: pct(threePuttHoles, totalHoles),
    upAndDownPct: pct(upDownMakes, upDownChances),
    scramblingPct: pct(scrambleMakes, scrambleChances),
    sandSavePct: pct(sandMakes, sandChances),
    puttSplit: puttSplit(puttCounts),
  }
}

// The four headline tiles' values round by round, oldest → newest, for a
// sparkline under each number (#1354). Each point is the headline formula run
// on one round, so the line and the number can't disagree. Whole rounds only
// (a half round's putts would read as a great day; a 9-hole round's go on
// the 18-hole scale in shortGameStats, #1926); the last 10 rounds with data;
// under 3 points the series is empty and no line is drawn.
export interface StatSparklines {
  fairwayPct: number[]
  girPct: number[]
  puttsPerRound: number[]
  upAndDownPct: number[]
}

const SPARK_MAX = 10
const SPARK_MIN = 3

export function statSparklines(rounds: DetailedRound[]): StatSparklines {
  const perRound = wholeRounds(rounds)
    .reverse()
    .map((r) => ({ b: ballStrikingStats([r]), s: shortGameStats([r]) }))
  const series = (pick: (p: (typeof perRound)[number]) => number | null): number[] => {
    const vs = perRound.map(pick).filter((v): v is number => v != null).slice(-SPARK_MAX)
    return vs.length >= SPARK_MIN ? vs : []
  }
  return {
    fairwayPct: series((p) => p.b.fairwayPct),
    girPct: series((p) => p.b.girPct),
    puttsPerRound: series((p) => p.s.puttsPerRound),
    upAndDownPct: series((p) => p.s.upAndDownPct),
  }
}

// A series laid into a w × h box, evenly spaced, the highest value at the
// top (y = 0). No axis, so the line uses the series' own range; a flat
// series sits on the middle line.
export function sparkPoints(values: number[], w: number, h: number): { x: number; y: number }[] {
  const lo = Math.min(...values)
  const span = Math.max(...values) - lo
  const step = values.length > 1 ? w / (values.length - 1) : 0
  return values.map((v, i) => ({ x: i * step, y: span > 0 ? h - ((v - lo) / span) * h : h / 2 }))
}

function puttSplit(counts: number[]): PuttSplit | null {
  const holes = counts.reduce((a, b) => a + b, 0)
  if (holes === 0) return null
  const keys = ['1', '2', '3+'] as const
  const pcts = wholePercents(counts, holes)
  return { holes, buckets: keys.map((putts, i) => ({ putts, count: counts[i]!, pct: pcts[i]! })) }
}

// Floors each share, then hands the points left over to the largest
// remainders (earlier buckets win ties).
function wholePercents(counts: number[], total: number): number[] {
  const exact = counts.map((c) => (c / total) * 100)
  const pcts = exact.map(Math.floor)
  let left = 100 - pcts.reduce((a, b) => a + b, 0)
  const order = exact.map((e, i) => ({ i, rem: e - pcts[i]! })).sort((a, b) => b.rem - a.rem || a.i - b.i)
  for (const { i } of order) {
    if (left <= 0) break
    pcts[i]!++
    left--
  }
  return pcts
}

// ---------------------------------------------------------------------------
// Section 5: Patterns
// ---------------------------------------------------------------------------

export interface MissTendencyEntry {
  result: string
  count: number
  pct: number
}

export function missTendency(rounds: DetailedRound[]): MissTendencyEntry[] {
  const counts = new Map<string, number>()
  let total = 0
  for (const { shots } of flatten(rounds)) {
    for (const s of shots) {
      if (!s.shot_result) continue
      total += 1
      counts.set(s.shot_result, (counts.get(s.shot_result) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([result, count]) => ({
      result,
      count,
      pct: total > 0 ? (count / total) * 100 : 0,
    }))
    .sort((a, b) => b.count - a.count)
}

export interface CostlyLieEntry {
  lie: string
  avgQuality: number
  shots: number
}

// Cheap proxy for "most costly lie" — averages a quality score over each
// shot's result. Negative numbers = costly.
export function costlyLies(rounds: DetailedRound[]): CostlyLieEntry[] {
  const buckets = new Map<string, { sum: number; n: number }>()
  for (const { shots } of flatten(rounds)) {
    for (const s of shots) {
      if (!s.lie_type || !s.shot_result) continue
      // shot_result comes from the DB as unconstrained text; cast and
      // fall back to 0 so an unknown value (legacy / hand-edited row)
      // contributes neutrally rather than crashing or skewing the bucket.
      const q = RESULT_QUALITY[s.shot_result as ShotResult] ?? 0
      const b = buckets.get(s.lie_type) ?? { sum: 0, n: 0 }
      b.sum += q
      b.n += 1
      buckets.set(s.lie_type, b)
    }
  }
  return [...buckets.entries()]
    .filter(([, b]) => b.n >= 5)
    .map(([lie, b]) => ({ lie, avgQuality: b.sum / b.n, shots: b.n }))
    .sort((a, b) => a.avgQuality - b.avgQuality)
}

export interface ClubAccuracyEntry {
  club: string
  avgLateralYards: number
  shots: number
}

export function clubAccuracy(rounds: DetailedRound[]): ClubAccuracyEntry[] {
  const buckets = new Map<string, { sum: number; n: number }>()
  for (const { shots } of flatten(rounds)) {
    for (const s of shots) {
      if (!s.club) continue
      // Club accuracy is a full-swing dispersion stat. Putts carry start/aim/
      // end coords too, but their lateral miss in yards is meaningless and
      // would otherwise surface the putter in "most accurate" — exclude them.
      if (s.club === 'putter' || s.lie_type === 'green') continue
      if (
        s.start_lat == null ||
        s.start_lng == null ||
        s.aim_lat == null ||
        s.aim_lng == null ||
        s.end_lat == null ||
        s.end_lng == null
      ) {
        continue
      }
      const lateral = lateralMissYards({
        startLat: s.start_lat,
        startLng: s.start_lng,
        aimLat: s.aim_lat,
        aimLng: s.aim_lng,
        endLat: s.end_lat,
        endLng: s.end_lng,
      })
      if (!Number.isFinite(lateral)) continue
      const b = buckets.get(s.club) ?? { sum: 0, n: 0 }
      b.sum += lateral
      b.n += 1
      buckets.set(s.club, b)
    }
  }
  return [...buckets.entries()]
    .filter(([, b]) => b.n >= 3)
    .map(([club, b]) => ({ club, avgLateralYards: b.sum / b.n, shots: b.n }))
    .sort((a, b) => a.avgLateralYards - b.avgLateralYards)
}

export interface SlopeImpactEntry<T extends string> {
  slope: T
  avgQuality: number
  shots: number
}

export interface SlopeImpact {
  forward: SlopeImpactEntry<LieSlopeForward>[]
  side: SlopeImpactEntry<LieSlopeSide>[]
}

// Backfill slope axes for legacy rows so impact stats include pre-split data.
function isLieSlopeForward(v: string | null): v is LieSlopeForward {
  return v === 'uphill' || v === 'level' || v === 'downhill'
}
function isLieSlopeSide(v: string | null): v is LieSlopeSide {
  return v === 'ball_above' || v === 'ball_below'
}

function readSlopeAxes(s: ShotRow): {
  forward: LieSlopeForward | null
  side: LieSlopeSide | null
} {
  const forward = isLieSlopeForward(s.lie_slope_forward) ? s.lie_slope_forward : null
  const side = isLieSlopeSide(s.lie_slope_side) ? s.lie_slope_side : null
  if (forward || side) return { forward, side }
  if (s.lie_slope === 'uphill' || s.lie_slope === 'level' || s.lie_slope === 'downhill') {
    return { forward: s.lie_slope, side: null }
  }
  if (s.lie_slope === 'ball_above' || s.lie_slope === 'ball_below') {
    return { forward: null, side: s.lie_slope }
  }
  return { forward: null, side: null }
}

export function slopeImpact(rounds: DetailedRound[]): SlopeImpact {
  const forwardBuckets = new Map<LieSlopeForward, { sum: number; n: number }>()
  const sideBuckets = new Map<LieSlopeSide, { sum: number; n: number }>()
  for (const { shots } of flatten(rounds)) {
    for (const s of shots) {
      if (!s.shot_result) continue
      const q = RESULT_QUALITY[s.shot_result as ShotResult] ?? 0
      const axes = readSlopeAxes(s)
      if (axes.forward) {
        const b = forwardBuckets.get(axes.forward) ?? { sum: 0, n: 0 }
        b.sum += q
        b.n += 1
        forwardBuckets.set(axes.forward, b)
      }
      if (axes.side) {
        const b = sideBuckets.get(axes.side) ?? { sum: 0, n: 0 }
        b.sum += q
        b.n += 1
        sideBuckets.set(axes.side, b)
      }
    }
  }
  return {
    forward: [...forwardBuckets.entries()]
      .filter(([, b]) => b.n >= 3)
      .map(([slope, b]) => ({ slope, avgQuality: b.sum / b.n, shots: b.n }))
      .sort((a, b) => a.avgQuality - b.avgQuality),
    side: [...sideBuckets.entries()]
      .filter(([, b]) => b.n >= 3)
      .map(([slope, b]) => ({ slope, avgQuality: b.sum / b.n, shots: b.n }))
      .sort((a, b) => a.avgQuality - b.avgQuality),
  }
}

export interface RecoveryRateStat {
  recoveryPct: number | null
  totalRoughShots: number
}

export function recoveryFromRough(rounds: DetailedRound[]): RecoveryRateStat {
  let total = 0
  let recovered = 0
  for (const { shots } of flatten(rounds)) {
    for (let i = 0; i < shots.length; i++) {
      const s = shots[i]!
      if (s.lie_type !== 'rough') continue
      total += 1
      const next = shots[i + 1]
      if (!next) continue
      if (next.lie_type === 'green' || next.lie_type === 'fairway') {
        recovered += 1
      }
    }
  }
  return {
    recoveryPct: pct(recovered, total),
    totalRoughShots: total,
  }
}

// ---------------------------------------------------------------------------
// Combined entry point
// ---------------------------------------------------------------------------

export interface DetailedStats {
  rounds: number
  holesPlayed: number
  sg: SGAverages
  sgTrend: SGTrendPoint[]
  approachByDistance: ApproachBandStat[]
  scoring: ScoringStats
  /** The best 18-hole round, which and where (#1647); rounds come newest
   *  first. Over every one in the window, as scoring.bestRound is. */
  best: BestRound | null
  /** The best 9-hole round, the same way (#1926). */
  bestNine: BestRound | null
  scoringDistribution: ReturnType<typeof scoringDistribution>
  ballStriking: BallStrikingStats
  shortGame: ShortGameStats
  sparklines: StatSparklines
  missTendency: MissTendencyEntry[]
  costlyLies: CostlyLieEntry[]
  clubAccuracy: ClubAccuracyEntry[]
  recovery: RecoveryRateStat
  slopeImpact: SlopeImpact
}

export function computeDetailedStats(
  rounds: DetailedRound[],
  handicap: number,
): DetailedStats {
  const holesPlayed = flatten(rounds).filter(({ hs }) => isPlayed(hs)).length
  return {
    rounds: rounds.length,
    holesPlayed,
    sg: sgAverages(rounds),
    sgTrend: sgTrend(rounds),
    approachByDistance: approachByDistance(rounds, handicap),
    scoring: scoringStats(rounds),
    best: bestRound(rounds, rounds.length),
    bestNine: bestRound(rounds, rounds.length, 9),
    scoringDistribution: scoringDistribution(rounds),
    ballStriking: ballStrikingStats(rounds),
    shortGame: shortGameStats(rounds),
    sparklines: statSparklines(rounds),
    missTendency: missTendency(rounds),
    costlyLies: costlyLies(rounds),
    clubAccuracy: clubAccuracy(rounds),
    recovery: recoveryFromRough(rounds),
    slopeImpact: slopeImpact(rounds),
  }
}

// Re-export so consumers can import the shape constants.
export const APPROACH_BAND_KEYS = APPROACH_BANDS.map((b) => b.key)

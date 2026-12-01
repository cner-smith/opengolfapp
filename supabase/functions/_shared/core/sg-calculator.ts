import { NEAR_GREEN_YARDS, type ShotCategory } from './constants.ts'
import {
  APPROACH_BASELINES,
  AROUND_GREEN_BASELINES,
  PUTTING_BASELINES,
  interpolateBaseline,
  teeBaseline,
  type HandicapBracket,
} from './sg-baselines.ts'
import { FEET_PER_YARD, haversineYards } from './units.ts'
import type { SGBreakdown, Shot } from './types.ts'

export function getShotCategory(
  shot: Pick<Shot, 'lieType' | 'distanceToTarget'>,
  par: number,
  shotNumber: number,
): ShotCategory {
  if (shot.lieType === 'green') return 'putting'
  if (
    shot.distanceToTarget !== undefined &&
    shot.distanceToTarget <= NEAR_GREEN_YARDS
  ) {
    return 'around_green'
  }
  if (isTeeLineShot(par, shotNumber === 1)) return 'off_tee'
  return 'approach'
}

/** The tee shot of a par 4 or 5 starts from Broadie's tee line (#998); a par-3
 *  tee shot counts as an approach. */
export function isTeeLineShot(par: number | null | undefined, firstShot: boolean): boolean {
  return firstShot && (par === 4 || par === 5)
}

/** Round-map marker category — the display vocabulary the map uses, distinct
 *  from the SG `ShotCategory`. */
export type ShotMarkerCategory = 'tee' | 'approach' | 'around-green' | 'putt'

// Any tee-lie shot renders as a tee marker even on a par 3, where SG counts
// the tee shot as approach — the marker reflects what the player sees, not the
// SG category.
export function getShotMarkerCategory(
  shot: Pick<Shot, 'lieType' | 'distanceToTarget'>,
  par: number,
  shotNumber: number,
): ShotMarkerCategory {
  if (shot.lieType === 'tee') return 'tee'
  const cat = getShotCategory(shot, par, shotNumber)
  if (cat === 'putting') return 'putt'
  if (cat === 'around_green') return 'around-green'
  if (cat === 'off_tee') return 'tee'
  return 'approach'
}

/** Category for the expected-strokes readout from a ball `distanceYards` from the
 *  pin, with no lie data: around-green inside NEAR_GREEN_YARDS, the tee line for
 *  the tee shot of a par 4/5 (#998), otherwise approach. */
export function startCategory(distanceYards: number, teeShot: boolean): ShotCategory {
  if (distanceYards <= NEAR_GREEN_YARDS) return 'around_green'
  return teeShot ? 'off_tee' : 'approach'
}

/** Expected strokes to hole out from a ball `distanceYards` from the pin, off
 *  the green: the category from the distance, the baseline read at whole yards. */
export function expectedFromBall(
  distanceYards: number,
  teeShot: boolean,
  handicap: number,
): number | null {
  return getExpectedStrokes(startCategory(distanceYards, teeShot), Math.round(distanceYards), undefined, handicap)
}

/**
 * A putt's length in feet: its saved length (shots.putt_distance_ft, see
 * savedPuttFt), else the map distance from its start to the pin. The saved
 * length wins because GPS can't tell putts a few feet apart (owner Q1,
 * 2026-11-15). Null when neither is known.
 */
export function puttLengthFt(savedFt: number | null, toPinYards: number | null): number | null {
  return savedFt ?? (toPinYards == null ? null : toPinYards * FEET_PER_YARD)
}

/**
 * A saved shot's leg on the map (its start to the next start, or to the pin
 * for the last shot), as the shot list and the map callout show it. A putt
 * reads in feet; its leg to the pin is its putt length, so the saved length
 * wins there. A putt's leg to the next shot is how far the ball rolled, which
 * only the map knows.
 */
export function shotLegReadout(args: {
  legYards: number
  toPin: boolean
  putt: boolean
  savedPuttFt: number | null
}): { yards: number; puttFt: number | null } {
  const { legYards, toPin, putt, savedPuttFt } = args
  if (!putt) return { yards: legYards, puttFt: null }
  return { yards: legYards, puttFt: toPin ? puttLengthFt(savedPuttFt, legYards)! : legYards * FEET_PER_YARD }
}

export interface BallReadout {
  /** Straight line from the ball to the pin; null with no pin. */
  yards: number | null
  /** Set for a putt: the readout shows feet. */
  puttFt: number | null
  expected: number | null
}

/**
 * The map's top readout: how far the ball is from the pin and the expected
 * strokes to hole out from there. A putt reads in feet: its saved putt length,
 * else the map distance (yards × 3). Null when there is nothing to show.
 */
export function ballReadout(args: {
  toPinYards: number | null
  putt: boolean
  savedPuttFt: number | null
  teeShot: boolean
  handicap: number
}): BallReadout | null {
  const { toPinYards: yards, putt, savedPuttFt, teeShot, handicap } = args
  const puttFt = putt ? puttLengthFt(savedPuttFt, yards) : null
  if (puttFt != null) {
    return { yards, puttFt, expected: getExpectedStrokes('putting', undefined, puttFt, handicap) }
  }
  if (yards == null) return null
  return { yards, puttFt: null, expected: expectedFromBall(yards, teeShot, handicap) }
}

// A handicap between two brackets blends their baselines by how far it sits
// between them (#1541): a 12.4 is 52% the 10 row and 48% the 15 row. Snapping
// graded a 12.4 as a 15 and moved every SG a whole bracket at 12.0 → 12.1.
export function getExpectedStrokes(
  category: ShotCategory,
  distanceYards: number | undefined,
  distanceFt: number | undefined,
  handicap: number,
): number | null {
  if (!Number.isFinite(handicap)) return null
  const h = Math.min(30, Math.max(0, handicap))
  const lo = Math.min(25, Math.floor(h / 5) * 5) as HandicapBracket
  const w = (h - lo) / 5
  const a = bracketExpected(category, distanceYards, distanceFt, lo)
  if (w === 0 || a == null) return a
  const b = bracketExpected(category, distanceYards, distanceFt, (lo + 5) as HandicapBracket)
  return b == null ? null : a + w * (b - a)
}

function bracketExpected(
  category: ShotCategory,
  distanceYards: number | undefined,
  distanceFt: number | undefined,
  bracket: HandicapBracket,
): number | null {
  if (category === 'putting' && distanceFt !== undefined) {
    return interpolateBaseline(PUTTING_BASELINES[bracket], distanceFt)
  }
  if (category === 'around_green' && distanceYards !== undefined) {
    return interpolateBaseline(AROUND_GREEN_BASELINES[bracket], distanceYards)
  }
  if (category === 'off_tee' && distanceYards !== undefined) {
    return teeBaseline(bracket, distanceYards)
  }
  if (category === 'approach' && distanceYards !== undefined) {
    return interpolateBaseline(APPROACH_BASELINES[bracket], distanceYards)
  }
  return null
}

export function calculateShotSG(startExpected: number, endExpected: number): number {
  return startExpected - endExpected - 1
}

export interface ShotWithContext extends Shot {
  par: number
  isLastShot: boolean
}

const EMPTY_SG: SGBreakdown = {
  offTee: 0,
  approach: 0,
  aroundGreen: 0,
  putting: 0,
  total: 0,
}

function startDistanceFt(shot: Shot): number | undefined {
  return shot.lieType === 'green' ? shot.puttDistanceFt : undefined
}

function holedOut(shot: Shot): boolean {
  return shot.lieType === 'green' && shot.puttResult === 'made'
}

// A shot played from (within this of) the spot an OB or penalty shot was
// played from is the stroke-and-distance replay. A fixed radius: a web re-tee
// tap or a GPS mark lands well inside it, a casual drop up the hole lands far
// outside. Only the row straight after is checked — the save flows write the
// replay next.
export const REPLAY_YARDS = 10

function isReplayOf(penalized: Shot, shot: Shot): boolean {
  if (
    penalized.startLat !== undefined &&
    penalized.startLng !== undefined &&
    shot.startLat !== undefined &&
    shot.startLng !== undefined
  ) {
    return haversineYards(penalized.startLat, penalized.startLng, shot.startLat, shot.startLng) <= REPLAY_YARDS
  }
  if (penalized.distanceToTarget !== undefined && shot.distanceToTarget !== undefined) {
    return Math.abs(penalized.distanceToTarget - shot.distanceToTarget) <= REPLAY_YARDS
  }
  return false
}

export interface ShotSG {
  category: ShotCategory
  /** Strokes gained on this shot, penalty stroke included. */
  sg: number
}

// Per-shot SG for one hole's shots, in order; null where a start or end
// position can't be valued (no distance data). The one place the per-shot
// rule lives — calculateRoundSG sums it, the Stats approach chart buckets it.
export function perShotSG(
  shots: ShotWithContext[],
  handicap: number,
): (ShotSG | null)[] {
  // Each shot's start: its category and the expected strokes from there. The
  // replay after an OB or a penalty (water) keeps that shot's category (#1094,
  // #1097) — a re-tee is a tee shot whatever its shot number or inferred lie.
  const starts: { category: ShotCategory; expected: number | null }[] = []
  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i]!
    const prev = shots[i - 1]
    const category =
      (prev?.ob || prev?.penalty) && isReplayOf(prev, shot)
        ? starts[i - 1]!.category
        : getShotCategory(shot, shot.par, shot.shotNumber)
    starts.push({
      category,
      expected: getExpectedStrokes(category, shot.distanceToTarget, startDistanceFt(shot), handicap),
    })
  }

  return shots.map((shot, i) => {
    const { category, expected: startExpected } = starts[i]!
    if (startExpected === null) return null
    const next = shots[i + 1] ? starts[i + 1]! : undefined

    let endExpected: number
    // Out of bounds ends where the next shot is played from: the same spot for
    // a stroke-and-distance replay, further up for a drop (#1094). With no
    // next row, or one with no position, it is stroke and distance — "Skip
    // all, just track location" is always visible, so a player who drops
    // without logging the recovery is normal use, and reading isLastShot below
    // would zero endExpected and return a large POSITIVE sg. A penalty shot
    // (the Penalty result, used for water, a lost or an unplayable ball, and
    // Golf Pad's Penalty outcome) is the same unless it was holed (#1148).
    if (shot.ob || (shot.penalty && !holedOut(shot))) {
      endExpected = next?.expected ?? startExpected
    } else if (shot.isLastShot || holedOut(shot) || !next) {
      endExpected = 0
    } else if (next.expected === null) {
      // The end position can't be valued: skip rather than book it as holed
      // (#668).
      return null
    } else {
      endExpected = next.expected
    }

    const penaltyAdjust = shot.penalty || shot.ob ? -1 : 0
    return { category, sg: calculateShotSG(startExpected, endExpected) + penaltyAdjust }
  })
}

export function calculateRoundSG(
  shots: ShotWithContext[],
  handicap: number,
): SGBreakdown {
  const breakdown: SGBreakdown = { ...EMPTY_SG }
  for (const shot of perShotSG(shots, handicap)) {
    if (!shot) continue
    switch (shot.category) {
      case 'off_tee':
        breakdown.offTee += shot.sg
        break
      case 'approach':
        breakdown.approach += shot.sg
        break
      case 'around_green':
        breakdown.aroundGreen += shot.sg
        break
      case 'putting':
        breakdown.putting += shot.sg
        break
    }
  }
  breakdown.total =
    breakdown.offTee + breakdown.approach + breakdown.aroundGreen + breakdown.putting
  return breakdown
}


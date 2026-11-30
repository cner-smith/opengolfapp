import { describe, expect, it } from 'vitest'
import {
  ballReadout,
  puttLengthFt,
  shotLegReadout,
  calculateRoundSG,
  expectedFromBall,
  isTeeLineShot,
  calculateShotSG,
  getExpectedStrokes,
  getShotCategory,
  type ShotWithContext,
} from './sg-calculator'
import { getHandicapBracket, interpolateBaseline } from './sg-baselines'
import type { Shot } from './types'

function shotCtx(
  shot: Partial<Shot> & { par: number; isLastShot: boolean; shotNumber: number },
): ShotWithContext {
  return {
    id: shot.id ?? 'shot',
    holeScoreId: shot.holeScoreId ?? 'hs',
    userId: shot.userId ?? 'user',
    shotNumber: shot.shotNumber,
    par: shot.par,
    isLastShot: shot.isLastShot,
    distanceToTarget: shot.distanceToTarget,
    lieType: shot.lieType,
    puttDistanceFt: shot.puttDistanceFt,
    puttResult: shot.puttResult,
    penalty: shot.penalty,
    ob: shot.ob,
  }
}

describe('getHandicapBracket', () => {
  it('floors low handicaps to 0', () => {
    expect(getHandicapBracket(0)).toBe(0)
    expect(getHandicapBracket(2)).toBe(0)
  })
  it('caps at 30 for very high handicaps', () => {
    expect(getHandicapBracket(45)).toBe(30)
  })
  it('returns the right bracket in the middle', () => {
    expect(getHandicapBracket(14)).toBe(15)
    expect(getHandicapBracket(20)).toBe(20)
  })
})

describe('interpolateBaseline', () => {
  it('returns endpoints when distance is at or beyond bounds', () => {
    const table = { 5: 1, 10: 2 }
    expect(interpolateBaseline(table, 0)).toBe(1)
    expect(interpolateBaseline(table, 5)).toBe(1)
    expect(interpolateBaseline(table, 10)).toBe(2)
    expect(interpolateBaseline(table, 100)).toBe(2)
  })
  it('linearly interpolates between keys', () => {
    expect(interpolateBaseline({ 0: 0, 10: 10 }, 5)).toBeCloseTo(5)
    expect(interpolateBaseline({ 0: 0, 10: 10 }, 7.5)).toBeCloseTo(7.5)
  })
})

describe('getShotCategory', () => {
  it('returns putting on the green', () => {
    expect(getShotCategory({ lieType: 'green' }, 4, 2)).toBe('putting')
  })
  it('returns around_green within 30 yards', () => {
    expect(getShotCategory({ lieType: 'fairway', distanceToTarget: 25 }, 4, 2)).toBe(
      'around_green',
    )
  })
  it('returns off_tee for shot 1 of par 4/5', () => {
    expect(getShotCategory({ lieType: 'tee', distanceToTarget: 400 }, 4, 1)).toBe('off_tee')
    expect(getShotCategory({ lieType: 'tee', distanceToTarget: 540 }, 5, 1)).toBe('off_tee')
  })
  it('returns approach for non-tee long shots', () => {
    expect(getShotCategory({ lieType: 'fairway', distanceToTarget: 150 }, 4, 2)).toBe('approach')
  })
})

// #1541: a handicap between brackets blends the two neighbours by distance,
// instead of snapping (a 12.4 was graded as a 15). Hand-worked from the tables.
describe('getExpectedStrokes blends neighbouring brackets', () => {
  it('putting 10 ft at 12.4 = 52% of the 10 row + 48% of the 15 row', () => {
    // 1.56 + 0.48 × (1.65 − 1.56) = 1.6032
    expect(getExpectedStrokes('putting', undefined, 10, 12.4)).toBeCloseTo(1.6032, 6)
  })
  it('approach 150 yd at 12.4', () => {
    // 3.64 + 0.48 × (3.95 − 3.64) = 3.7888
    expect(getExpectedStrokes('approach', 150, undefined, 12.4)).toBeCloseTo(3.7888, 6)
  })
  it('off the tee 400 yd at 12.4 matches the tee line at 12.4', () => {
    // bracket 10: 2.38 + 0.41×0.75 + (0.0041 + 0.0025×0.75)×400 = 5.0775
    // bracket 15: 2.38 + 0.41×1.00 + (0.0041 + 0.0025×1.00)×400 = 5.43
    // 5.0775 + 0.48 × 0.3525 = 5.2467
    expect(getExpectedStrokes('off_tee', 400, undefined, 12.4)).toBeCloseTo(5.2467, 6)
  })
  it('a bracket handicap reads its own row', () => {
    expect(getExpectedStrokes('putting', undefined, 10, 10)).toBeCloseTo(1.56, 6)
    expect(getExpectedStrokes('putting', undefined, 10, 15)).toBeCloseTo(1.65, 6)
  })
  it('is continuous across the old 12 → 15 snap', () => {
    const a = getExpectedStrokes('putting', undefined, 10, 12.0)!
    const b = getExpectedStrokes('putting', undefined, 10, 12.1)!
    expect(b - a).toBeCloseTo(0.0018, 6) // 0.1 / 5 × 0.09
  })
  it('a handicap that is not a number gives no expectation', () => {
    expect(getExpectedStrokes('putting', undefined, 10, NaN)).toBeNull()
  })
  it('clamps plus handicaps to scratch and past 30 to 30', () => {
    expect(getExpectedStrokes('putting', undefined, 10, -2)).toBeCloseTo(1.37, 6)
    expect(getExpectedStrokes('putting', undefined, 10, 40)).toBeCloseTo(2.02, 6)
  })
})

describe('getExpectedStrokes', () => {
  it('returns null when no distance is provided', () => {
    expect(getExpectedStrokes('putting', undefined, undefined, 10)).toBeNull()
  })
  it('returns putting baseline for greens', () => {
    const e = getExpectedStrokes('putting', undefined, 10, 0)
    expect(e).toBeCloseTo(1.37)
  })
  it('returns approach baseline for fairway', () => {
    const e = getExpectedStrokes('approach', 150, undefined, 0)
    expect(e).toBeCloseTo(3.12)
  })
})

describe('calculateShotSG', () => {
  it('subtracts 1 from the strokes saved', () => {
    expect(calculateShotSG(3.12, 1.65)).toBeCloseTo(0.47)
  })
  it('returns negative for poor shots', () => {
    expect(calculateShotSG(3.12, 2.5)).toBeCloseTo(-0.38)
  })
})

describe('calculateRoundSG', () => {
  it('returns zeroed breakdown for empty input', () => {
    const r = calculateRoundSG([], 10)
    expect(r.total).toBe(0)
    expect(r.offTee + r.approach + r.aroundGreen + r.putting).toBe(0)
  })

  it('credits SG to off_tee on tee shots and approach mid-hole', () => {
    // Par 4: tee shot from 400yd (off_tee), approach 150yd (approach), 10ft putt holed.
    const shots: ShotWithContext[] = [
      shotCtx({
        par: 4,
        isLastShot: false,
        shotNumber: 1,
        lieType: 'tee',
        distanceToTarget: 400,
      }),
      shotCtx({
        par: 4,
        isLastShot: false,
        shotNumber: 2,
        lieType: 'fairway',
        distanceToTarget: 150,
      }),
      shotCtx({
        par: 4,
        isLastShot: true,
        shotNumber: 3,
        lieType: 'green',
        puttDistanceFt: 10,
        puttResult: 'made',
      }),
    ]
    const r = calculateRoundSG(shots, 0)
    expect(r.offTee).not.toBe(0)
    expect(r.approach).not.toBe(0)
    expect(r.putting).not.toBe(0)
    expect(r.total).toBeCloseTo(r.offTee + r.approach + r.aroundGreen + r.putting)
  })

  it('penalizes SG for OB / penalty shots', () => {
    const cleanShots: ShotWithContext[] = [
      shotCtx({
        par: 4,
        isLastShot: false,
        shotNumber: 1,
        lieType: 'tee',
        distanceToTarget: 400,
      }),
      shotCtx({
        par: 4,
        isLastShot: true,
        shotNumber: 2,
        lieType: 'green',
        puttDistanceFt: 5,
        puttResult: 'made',
      }),
    ]
    const obShots: ShotWithContext[] = [
      { ...cleanShots[0]!, ob: true },
      cleanShots[1]!,
    ]
    const clean = calculateRoundSG(cleanShots, 0)
    const ob = calculateRoundSG(obShots, 0)
    expect(ob.offTee).toBeLessThan(clean.offTee)
  })

  it('treats holed putt as ending at zero expected', () => {
    const shots: ShotWithContext[] = [
      shotCtx({
        par: 3,
        isLastShot: true,
        shotNumber: 2,
        lieType: 'green',
        puttDistanceFt: 5,
        puttResult: 'made',
      }),
    ]
    const r = calculateRoundSG(shots, 0)
    // 5ft putt expected ~1.14, made it in 1 → SG = 1.14 - 0 - 1 = +0.14
    expect(r.putting).toBeCloseTo(0.14, 2)
  })
})

describe('OB / stroke and distance', () => {
  // startExpected cancels against endExpected by construction, so -2 is exact
  // and independent of every baseline value. Do not hardcode baselines here.
  it('yields exactly -2 when the recovery shot IS logged', () => {
    const sg = calculateRoundSG(
      [
        shotCtx({ shotNumber: 1, par: 4, isLastShot: false, distanceToTarget: 400, lieType: 'tee' }),
        shotCtx({ shotNumber: 2, par: 4, isLastShot: false, distanceToTarget: 150, lieType: 'fairway', ob: true }),
        shotCtx({ shotNumber: 3, par: 4, isLastShot: false, distanceToTarget: 150, lieType: 'fairway' }),
        shotCtx({ shotNumber: 4, par: 4, isLastShot: true, distanceToTarget: 10, lieType: 'green', puttResult: 'made' }),
      ],
      15,
    )
    const clean = calculateRoundSG(
      [
        shotCtx({ shotNumber: 1, par: 4, isLastShot: false, distanceToTarget: 400, lieType: 'tee' }),
        shotCtx({ shotNumber: 2, par: 4, isLastShot: false, distanceToTarget: 150, lieType: 'fairway' }),
        shotCtx({ shotNumber: 3, par: 4, isLastShot: true, distanceToTarget: 10, lieType: 'green', puttResult: 'made' }),
      ],
      15,
    )
    expect(sg.total).toBeCloseTo(clean.total - 2, 5)
  })

  // THE REGRESSION THAT MOTIVATED THIS RULE. Positionally last => the old code
  // took endExpected = 0 and returned a large POSITIVE number.
  it('yields exactly -2 when the OB shot is the last logged row', () => {
    const sg = calculateRoundSG(
      [
        shotCtx({ shotNumber: 1, par: 4, isLastShot: false, distanceToTarget: 400, lieType: 'tee' }),
        shotCtx({ shotNumber: 2, par: 4, isLastShot: true, distanceToTarget: 150, lieType: 'fairway', ob: true }),
      ],
      15,
    )
    expect(sg.approach).toBeCloseTo(-2, 5)
    expect(sg.approach).toBeLessThan(0)
  })

  it('yields exactly -2 for a par-3 tee shot going OB', () => {
    const sg = calculateRoundSG(
      [shotCtx({ shotNumber: 1, par: 3, isLastShot: true, distanceToTarget: 165, lieType: 'tee', ob: true })],
      15,
    )
    expect(sg.approach).toBeCloseTo(-2, 5)
  })

  it('charges two OBs on one hole as -4', () => {
    const sg = calculateRoundSG(
      [
        shotCtx({ shotNumber: 1, par: 4, isLastShot: false, distanceToTarget: 400, lieType: 'tee', ob: true }),
        shotCtx({ shotNumber: 2, par: 4, isLastShot: true, distanceToTarget: 400, lieType: 'tee', ob: true }),
      ],
      15,
    )
    // The re-tee (shotNumber 2) is categorized 'approach', not 'off_tee' —
    // getShotCategory keys off_tee on shotNumber === 1 only (pre-existing,
    // out of scope here). Assert the combined total: -2 per OB shot holds
    // regardless of which SG bucket absorbs it.
    expect(sg.total).toBeCloseTo(-4, 5)
  })

  // A penalty shot as the last row is stroke and distance too, not holed
  // (#1148).
  it('yields exactly -2 when a penalty shot is the last logged row', () => {
    const sg = calculateRoundSG(
      [shotCtx({ shotNumber: 1, par: 4, isLastShot: true, distanceToTarget: 400, lieType: 'tee', penalty: true })],
      15,
    )
    expect(sg.offTee).toBeCloseTo(-2, 5)
  })
})


// Hand-worked from sg-baselines, handicap 15 (bracket 15) unless noted.
describe('isTeeLineShot', () => {
  it.each([
    [4, true, true],
    [5, true, true],
    [3, true, false], // a par-3 tee shot is an approach
    [4, false, false],
    [null, true, false], // par not known yet
  ] as const)('par %s, first shot %s → %s', (par, first, want) => {
    expect(isTeeLineShot(par, first)).toBe(want)
  })
})

describe('expectedFromBall', () => {
  it('reads approach at whole yards: 137.4 yd → 137', () => {
    // APPROACH 125 3.74, 150 3.95: 3.74 + (12/25)·0.21 = 3.8408 (137.4 unrounded would be 3.84416)
    expect(expectedFromBall(137.4, false, 15)).toBeCloseTo(3.8408, 6)
  })
  it('reads the tee line for a par 4/5 tee shot', () => {
    // teeBaseline(15, 400): w = 1 → 2.38 + 0.41 + (0.0041 + 0.0025)·400 = 2.79 + 2.64 = 5.43
    expect(expectedFromBall(400, true, 15)).toBeCloseTo(5.43, 6)
  })
  it('reads around-green inside 30 yd, tee shot or not', () => {
    // AROUND_GREEN[15][20] = 2.97
    expect(expectedFromBall(20, true, 15)).toBeCloseTo(2.97, 6)
  })
})

// #1481 / owner Q1: a putt reads its saved length first, the map only when none is saved.
describe('puttLengthFt', () => {
  it('saved length first, else the map distance in feet, else nothing', () => {
    expect(puttLengthFt(8, 29 / 3)).toBe(8)
    expect(puttLengthFt(null, 29 / 3)).toBeCloseTo(29, 9)
    expect(puttLengthFt(0, 10)).toBe(0)
    expect(puttLengthFt(null, null)).toBeNull()
    expect(puttLengthFt(8, null)).toBe(8)
  })
})

describe('shotLegReadout', () => {
  it("a putt's leg to the pin is its saved length", () => {
    expect(shotLegReadout({ legYards: 29 / 3, toPin: true, putt: true, savedPuttFt: 8 })).toEqual({ yards: 29 / 3, puttFt: 8 })
  })

  it("with none saved, a putt's leg to the pin is the map distance in feet", () => {
    expect(shotLegReadout({ legYards: 10, toPin: true, putt: true, savedPuttFt: null })).toEqual({ yards: 10, puttFt: 30 })
  })

  it("a putt's leg to the next shot is how far it rolled, whatever its saved length", () => {
    expect(shotLegReadout({ legYards: 2, toPin: false, putt: true, savedPuttFt: 8 })).toEqual({ yards: 2, puttFt: 6 })
  })

  it('a full shot reads yards, never feet', () => {
    expect(shotLegReadout({ legYards: 150, toPin: true, putt: false, savedPuttFt: 8 })).toEqual({ yards: 150, puttFt: null })
  })
})

describe('ballReadout', () => {
  const base = { teeShot: false, handicap: 15 }
  it('a putt reads its saved length, not the map distance', () => {
    // saved 10 ft: PUTTING[15][10] = 1.65 (the map's 5 yd = 15 ft would read 1.92)
    expect(ballReadout({ ...base, toPinYards: 5, putt: true, savedPuttFt: 10 })).toEqual({
      yards: 5,
      puttFt: 10,
      expected: 1.65,
    })
  })
  it('a putt with no saved length reads the map distance × 3', () => {
    // 5 yd → 15 ft: PUTTING[15][15] = 1.92
    const r = ballReadout({ ...base, toPinYards: 5, putt: true, savedPuttFt: null })
    expect(r?.puttFt).toBe(15)
    expect(r?.expected).toBeCloseTo(1.92, 6)
  })
  it('a saved putt shows with no pin', () => {
    expect(ballReadout({ ...base, toPinYards: null, putt: true, savedPuttFt: 10 })).toEqual({
      yards: null,
      puttFt: 10,
      expected: 1.65,
    })
  })
  it('is null with no pin and no saved length', () => {
    expect(ballReadout({ ...base, toPinYards: null, putt: true, savedPuttFt: null })).toBeNull()
    expect(ballReadout({ ...base, toPinYards: null, putt: false, savedPuttFt: null })).toBeNull()
  })
  it('a full shot reads yards and ignores a putt length', () => {
    // APPROACH[15][150] = 3.95
    const r = ballReadout({ ...base, toPinYards: 150, putt: false, savedPuttFt: 10 })
    expect(r?.yards).toBe(150)
    expect(r?.puttFt).toBeNull()
    expect(r?.expected).toBeCloseTo(3.95, 6)
  })
  it('a par 4/5 tee shot reads the tee line', () => {
    // 5.43, worked above
    expect(ballReadout({ toPinYards: 400, putt: false, savedPuttFt: null, teeShot: true, handicap: 15 })?.expected).toBeCloseTo(5.43, 6)
  })
})

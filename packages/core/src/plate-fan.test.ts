import { describe, expect, it } from 'vitest'
import { fanPlates, nearestCrumb, plateBox, plateWidth, type ScreenPt } from './plate-fan'

const overlap = (a: number[], b: number[]) => a[0]! < b[2]! && a[2]! > b[0]! && a[1]! < b[3]! && a[3]! > b[1]!

describe('fanPlates', () => {
  it('puts a lone plate up and to the right', () => {
    expect(fanPlates([[100, 100]], [])).toEqual(['ur'])
  })

  it('sends a second plate to another side when the first would cover it', () => {
    const dots: ScreenPt[] = [
      [100, 100],
      [102, 105],
    ]
    const sides = fanPlates(dots, [])
    expect(sides[0]).toBe('ur')
    expect(sides[1]).not.toBe('ur')
    expect(overlap(plateBox(dots[0]!, sides[0]!), plateBox(dots[1]!, sides[1]!))).toBe(false)
  })

  it('keeps a plate off the pin', () => {
    // The pin sits inside the dot's up-right plate box.
    expect(fanPlates([[100, 100]], [[130, 90]])).toEqual(['dr'])
  })

  it('keeps a plate off the selected disc', () => {
    // The selected disc is just right of the dot: both right-hand sides come within its ring.
    expect(fanPlates([[100, 100]], [], [140, 100])).toEqual(['ul'])
  })

  it('still separates plates when every side touches something', () => {
    const dots: ScreenPt[] = [
      [100, 100],
      [101, 101],
    ]
    const others: ScreenPt[] = [
      [130, 90],
      [130, 110],
      [70, 90],
      [70, 110],
    ]
    const sides = fanPlates(dots, others)
    expect(overlap(plateBox(dots[0]!, sides[0]!), plateBox(dots[1]!, sides[1]!))).toBe(false)
  })

  // #737: plates with a club are wider; the boxes below are 56 wide (shot 3, "putt").
  it('a wide plate steps off a neighbour dot it would cover', () => {
    // A's up-right box [120,79,176,99] reaches B's dot at x 160 (and so does
    // down-right); up-left [24,79,80,99] is clear. B's up-right is clear.
    // At the one-digit width A's box ends at 140 and both stay up-right.
    const dots: ScreenPt[] = [
      [100, 100],
      [160, 100],
    ]
    expect(fanPlates(dots, [], undefined, [56, 56])).toEqual(['ul', 'ur'])
  })

  it('a wide plate keeps off the pin', () => {
    // Pin at (165, 90): inside the 56-wide up-right box [120,79,176,99], 11
    // above the down-right box's top (101), outside the 6 margin. A one-digit
    // box ends at 140, so it would have stayed up-right.
    expect(fanPlates([[100, 100]], [[165, 90]], undefined, [56])).toEqual(['dr'])
  })

  it('a wide plate clears a wide plate placed before it', () => {
    // A: up-right [120,79,176,99]. B at (130,121): its up-right [150,100,206,120]
    // touches A's box (100 < 99 + 2), its down-right [150,122,206,142] is clear.
    // One-digit boxes ([120..140] and [150..170]) never meet.
    const dots: ScreenPt[] = [
      [100, 100],
      [130, 121],
    ]
    const sides = fanPlates(dots, [], undefined, [56, 56])
    expect(sides).toEqual(['ur', 'dr'])
    expect(overlap(plateBox(dots[0]!, sides[0]!, 56), plateBox(dots[1]!, sides[1]!, 56))).toBe(false)
  })
})

describe('fanPlates — obstacles (#1389)', () => {
  // A callout box over the dot's up-right plate [120,79,140,99]; the
  // down-right one [120,101,140,121] is 2 below it, outside the margin.
  const callout: [number, number, number, number] = [118, 53, 234, 99]

  it('moves a plate out from under the callout', () => {
    expect(fanPlates([[100, 100]], [])).toEqual(['ur'])
    expect(fanPlates([[100, 100]], [], undefined, undefined, [callout])).toEqual(['dr'])
  })

  it('a plate under the callout and one beside it both clear it', () => {
    const dots: ScreenPt[] = [
      [100, 100],
      [100, 130],
    ]
    const sides = fanPlates(dots, [], undefined, undefined, [callout])
    for (const [i, d] of dots.entries()) expect(overlap(plateBox(d, sides[i]!), callout)).toBe(false)
    expect(overlap(plateBox(dots[0]!, sides[0]!), plateBox(dots[1]!, sides[1]!))).toBe(false)
  })
})

describe('fanPlates — crowded cluster beside the callout (#1389 emulator)', () => {
  // Erin Hills 1, shot 7 selected: the callout sits right of the cluster and
  // covers both right-hand sides of shots 5 and 6. Shot 5 takes up-left, so
  // every side of shot 6 touches something. Counting alone left 6 on its
  // first side, up-right, under the callout; it should graze 5 down-left.
  const callout: [number, number, number, number] = [118, 60, 234, 125]
  const dots: ScreenPt[] = [
    [100, 102],
    [100, 100],
  ]

  it('no plate ends under the callout, and the crowded one takes the least overlap', () => {
    const widths = [40, 70]
    const sides = fanPlates(dots, [], undefined, widths, [callout])
    expect(sides).toEqual(['ul', 'dl'])
    for (const [i, d] of dots.entries()) expect(overlap(plateBox(d, sides[i]!, widths[i]), callout)).toBe(false)
  })
})

describe('plateBox', () => {
  it('grows the plate away from its dot on either side', () => {
    expect(plateBox([100, 100], 'ur', 42)).toEqual([120, 79, 162, 99])
    expect(plateBox([100, 100], 'dl', 42)).toEqual([38, 101, 80, 121])
  })
})

describe('plateWidth', () => {
  it('is 20 for a one-digit number and 9 more a digit', () => {
    expect(plateWidth(4)).toBe(20)
    expect(plateWidth(12, null)).toBe(29)
  })

  it('adds a divider and about 7 a character for the club', () => {
    // 19 + 9 + 7 * 2 and 19 + 9 + 7 * 6.
    expect(plateWidth(1, 'Dr')).toBe(42)
    expect(plateWidth(3, 'Putter')).toBe(70)
  })
})

describe('nearestCrumb (#1755)', () => {
  // ~1 yd of latitude.
  const YD = 0.9144 / 111_320
  const at = (yds: number) => ({ lat: 35 + yds * YD, lng: -97 })

  it('picks the crumb nearest the tap when the hitbox catches more than one', () => {
    // Shot 4's dot 3 yd past the tap, shot 3's 1 yd short of it.
    expect(nearestCrumb(at(0), [{ i: 2, at: at(3) }, { i: 1, at: at(-1) }])).toBe(1)
  })

  it('reads a crumb caught twice (its dot and its OB ring) as one', () => {
    expect(nearestCrumb(at(0), [{ i: 0, at: at(2) }, { i: 0, at: at(2) }, { i: 3, at: at(5) }])).toBe(0)
  })

  it('is null when nothing was hit', () => {
    expect(nearestCrumb(at(0), [])).toBeNull()
  })
})

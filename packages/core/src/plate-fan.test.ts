import { describe, expect, it } from 'vitest'
import { fanPlates, nearestCrumb, plateBox, plateLayout, plateWidth, type ScreenPt } from './plate-fan'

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
  const clear = (dots: ScreenPt[], sides: string[], widths: number[], callout: number[]) => {
    const boxes = dots.map((d, i) => plateBox(d, sides[i] as never, widths[i]))
    for (const b of boxes) expect(overlap(b, callout)).toBe(false)
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i]!, boxes[j]!), `plates ${i} and ${j}`).toBe(false)
  }

  it('two plates boxed in by the callout step out instead of stacking', () => {
    // The callout covers both right-hand sides; 5 takes up-left, and every
    // near side of 6 touches 5's plate or the callout.
    const callout = [118, 60, 234, 125]
    const dots: ScreenPt[] = [
      [100, 102],
      [100, 100],
    ]
    const widths = [40, 70]
    const sides = fanPlates(dots, [], undefined, widths, [callout as [number, number, number, number]])
    clear(dots, sides, widths, callout)
  })

  it('Erin Hills 1 with shot 7 selected: no plate under the callout or another plate', () => {
    // dp from the emulator (1080 px wide at 2.625): the cluster under the
    // selected disc, the callout to its right, the pin above.
    const anchor: ScreenPt = [205, 252]
    const dots: ScreenPt[] = [
      [183, 391], // 2 | 7i
      [201, 297], // 3 | SW
      [205, 286], // 4 | SW
      [203, 252], // 5 | SW
      [205, 268], // 6 | Putter
    ]
    const widths = [42, 42, 42, 42, 70]
    const callout = [236, 217, 351, 265]
    const pin: ScreenPt = [209, 226]
    const sides = fanPlates(dots, [pin], anchor, widths, [callout as [number, number, number, number]])
    clear(dots, sides, widths, callout)
  })
})

describe('plateLayout', () => {
  it('draws the near sides where they always were', () => {
    expect(plateLayout('ur')).toEqual({ left: false, plateTop: 1, leader: { left: 34.35, top: 9.3, height: 16, rotate: 70 } })
    expect(plateLayout('dl')).toEqual({ left: true, plateTop: 23, leader: { left: 8.15, top: 18.7, height: 16, rotate: 70 } })
  })

  it('puts a far plate where plateBox says, one plate height out', () => {
    // The marker box is 44 square on the dot: box top = 22 + plateBox top.
    expect(plateLayout('ur2').plateTop).toBe(22 + plateBox([0, 0], 'ur2')[1])
    expect(plateLayout('dl2').plateTop).toBe(22 + plateBox([0, 0], 'dl2')[1])
    expect(plateLayout('ul3').plateTop).toBe(22 + plateBox([0, 0], 'ul3')[1])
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

  it('adds a divider, 8 a character and some slack for the club', () => {
    // 23 + 9 + 8 * 2 and 23 + 9 + 8 * 6.
    expect(plateWidth(1, 'GW')).toBe(48)
    expect(plateWidth(3, 'Putter')).toBe(80)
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

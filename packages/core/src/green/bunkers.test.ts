import { describe, expect, it } from 'vitest'
import type { GeoPoint } from '../shot-dispersion-geo'
import { bunkerSpan, bunkerTagSpot, greensideBunkers, pinToBunkers, ringGapM, sandStipple, softRing } from './bunkers'

// Rings built in metres about a point near Oklahoma City (same metres-per-degree as the module).
const LAT0 = 35.5
const LNG0 = -97.5
const M_LAT = 111_320
const M_LNG = M_LAT * Math.cos((LAT0 * Math.PI) / 180)
const at = (x: number, y: number): GeoPoint => ({ lat: LAT0 + y / M_LAT, lng: LNG0 + x / M_LNG })
const rect = (x: number, y: number, w: number, h: number) => [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)]

const green = rect(0, 0, 20, 20)

describe('greensideBunkers', () => {
  it('keeps a bunker 14 m off the edge and one touching it; drops one 16 m off', () => {
    const near = rect(34, 5, 5, 5)
    const touching = rect(18, 5, 5, 5)
    const far = rect(36, 5, 5, 5)
    expect(ringGapM(green, near)).toBeCloseTo(14, 1)
    expect(greensideBunkers(green, [near, touching, far])).toEqual([near, touching])
  })
})

describe('bunkerSpan', () => {
  // Ball 100 m short of a 4 × 10 m bunker: near edge 100 m, far corner √(2² + 110²) = 110.02 m.
  const ball = at(0, -100)
  const bunker = rect(-2, 0, 4, 10)
  it('in yards: 100 m = 109 yd, 110.02 m = 120 yd', () => {
    expect(bunkerSpan(ball, bunker, 'yards')).toEqual({ near: 109, far: 120 })
  })
  it('in metres: 100 and 110', () => {
    expect(bunkerSpan(ball, bunker, 'meters')).toEqual({ near: 100, far: 110 })
  })
})

describe('bunkerTagSpot', () => {
  const ball = at(0, -100)
  const middle = at(0, 0)
  it('a bunker right of the green (ball to the south) tags its far-right point', () => {
    const s = bunkerTagSpot(ball, middle, rect(15, -2, 5, 4))
    expect(s.side).toBe('right')
    expect(s.at.lng).toBeCloseTo(at(20, 0).lng, 9)
  })
  it('a bunker left, long and short of the green', () => {
    expect(bunkerTagSpot(ball, middle, rect(-20, -2, 5, 4)).side).toBe('left')
    expect(bunkerTagSpot(ball, middle, rect(-2, 15, 4, 5)).side).toBe('long')
    expect(bunkerTagSpot(ball, middle, rect(-2, -20, 4, 5)).side).toBe('short')
  })
  it('turns with the player: from the east, a bunker to the north is right of the green', () => {
    expect(bunkerTagSpot(at(100, 0), middle, rect(-2, 15, 4, 5)).side).toBe('right')
  })
})

describe('pinToBunkers', () => {
  it('a bunker 9.144 m from the pin is 10 paces; one 30 m off (33 paces) gets no leg', () => {
    const legs = pinToBunkers(at(0, 0), [rect(9.144, -1, 3, 2), rect(30, -1, 3, 2)])
    expect(legs).toHaveLength(1)
    expect(legs[0]!.paces).toBe(10)
    expect(legs[0]!.to.lng).toBeCloseTo(at(9.144, 0).lng, 9)
  })
})

describe('softRing', () => {
  it('cuts every corner twice: 4 points become 16, none outside the square and no corner left', () => {
    const sq = rect(0, 0, 10, 10)
    const s = softRing(sq)
    expect(s).toHaveLength(16)
    const eps = 1e-12
    expect(s.every((p) => p.lng >= at(0, 0).lng - eps && p.lng <= at(10, 0).lng + eps)).toBe(true)
    expect(s.some((p) => sq.some((c) => Math.abs(c.lat - p.lat) < eps && Math.abs(c.lng - p.lng) < eps))).toBe(false)
  })
})

describe('sandStipple', () => {
  it('puts every dot inside the ring (a right triangle, legs 20)', () => {
    const d = sandStipple(
      [
        [0, 0],
        [20, 0],
        [0, 20],
      ],
      2,
      0.3,
    )
    const centres = [...d.matchAll(/M(-?[\d.]+) (-?[\d.]+)a([\d.]+)/g)].map((m) => [Number(m[1]) + Number(m[3]), Number(m[2])])
    expect(centres.length).toBeGreaterThan(20)
    expect(centres.every(([x, y]) => x! >= 0 && y! >= 0 && x! + y! <= 20)).toBe(true)
  })
})

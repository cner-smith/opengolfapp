import { describe, expect, it } from 'vitest'
import type { GeoPoint } from '../shot-dispersion-geo'
import { bunkerSpan, bunkerTagSpot, greensideBunkers, mergeTouchingBunkers, pinToBunkers, ringGapM, sandStipple, softRing } from './bunkers'
import { pointInRing } from '../green-outline'
import { decodePolyline } from './polyline'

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

describe('mergeTouchingBunkers', () => {
  const areaM2 = (r: GeoPoint[]) => {
    let a = 0
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      a += (r[j]!.lng - LNG0) * M_LNG * (r[i]!.lat - LAT0) * M_LAT - (r[i]!.lng - LNG0) * M_LNG * (r[j]!.lat - LAT0) * M_LAT
    }
    return Math.abs(a / 2)
  }

  it('one bunker split into two ways that share an edge becomes one, the size of both', () => {
    const out = mergeTouchingBunkers([rect(0, 0, 6, 4), rect(6, 0, 5, 4)])
    expect(out).toHaveLength(1)
    expect(areaM2(out[0]!)).toBeCloseTo(44, -0.5)
  })

  it('merges transitively: A touches B touches C, A and C apart', () => {
    expect(mergeTouchingBunkers([rect(0, 0, 4, 4), rect(4, 0, 4, 4), rect(8, 0, 4, 4)])).toHaveLength(1)
  })

  it('follows both shapes, never a hull: an L keeps its inside corner as grass', () => {
    const [l] = mergeTouchingBunkers([rect(0, 0, 10, 3), rect(0, 3, 3, 7)])
    expect(pointInRing(at(1.5, 8), l!)).toBe(true)
    expect(pointInRing(at(8.5, 1.5), l!)).toBe(true)
    expect(pointInRing(at(7, 7), l!)).toBe(false)
  })

  it('a bunker stored twice is drawn once, unchanged', () => {
    const b = rect(0, 0, 5, 5)
    expect(mergeTouchingBunkers([b, [...b]])).toEqual([b])
  })

  it('leaves bunkers half a metre apart as two (real pot bunkers sit this close)', () => {
    const pair = [rect(0, 0, 4, 4), rect(4.5, 0, 4, 4)]
    expect(mergeTouchingBunkers(pair)).toEqual(pair)
  })

  // Prod hole 03dc428b: one bunker traced twice in OSM, the two ways overlapping.
  it('merges a real OSM bunker mapped as two overlapping ways', () => {
    const ways = ['_axxcAnfd_vDJ]SMGSBKJKTCRNTi@K?MKKGKGKDMDIH?NCHGDEHCP@RHRPL', 'i}wxcAzgd_vDPGDK@GB[AMCGGMGKMOEICIEKOEOCUh@HJ@NCLKBMBKCK\\H@FDFBDHDJH@HAJCJEHBHN'].map(decodePolyline)
    const out = mergeTouchingBunkers(ways)
    expect(out).toHaveLength(1)
    for (const w of ways) for (const p of w) expect(ringGapM([p, p, p], out[0]!)).toBeLessThan(0.3)
  })

  // Quail Creek G&CC hole 1 (OSM ways 467551668 + 467551669): the satellite shows one bunker, but the ways are
  // 3.0 m apart, as far as many real pairs of separate bunkers; merging can't fix it without merging those too.
  it('keeps the Quail Creek hole 1 pair as two: they do not touch', () => {
    const ways = ['}r{{bAvetbyDh@AXe@VmA@e@Yo@Uo@YSe@TKPA`@Lh@?VW?YTCb@H`@TPTL', 'wl{{bAtctbyDTCXcAEiAB]Ys@O_@Uk@MGUA[NMRNh@X\\GPETDPJ\\?z@HZNT'].map(decodePolyline)
    expect(ringGapM(ways[0]!, ways[1]!)).toBeCloseTo(3, 1)
    expect(mergeTouchingBunkers(ways)).toEqual(ways)
  })
})

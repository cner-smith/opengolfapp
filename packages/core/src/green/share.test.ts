import { describe, expect, it } from 'vitest'
import type { GeoPoint } from '../shot-dispersion-geo'
import { meanEdgeGapM, outlineIoU, outlinesMatch, playersOutline, saneOutline, sharedGreenOutline, soloOutlineOk } from './share'

// Rings built in metres about a point near Oklahoma City, then turned into lat/lng.
const LAT0 = 35.5
const LNG0 = -97.5
const M_LAT = 111_194.9
const M_LNG = M_LAT * Math.cos((LAT0 * Math.PI) / 180)
const at = (x: number, y: number): GeoPoint => ({ lat: LAT0 + y / M_LAT, lng: LNG0 + x / M_LNG })
/** An axis-aligned w × h rectangle with its lower-left corner at (x, y). */
const rect = (x: number, y: number, w: number, h: number) => [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)]

describe('outlineIoU', () => {
  it('is 1 for the same ring and 0 for rings that do not touch', () => {
    expect(outlineIoU(rect(0, 0, 20, 20), rect(0, 0, 20, 20))).toBeCloseTo(1, 2)
    expect(outlineIoU(rect(0, 0, 20, 20), rect(30, 0, 20, 20))).toBe(0)
  })
  it('a 20 × 20 m square shifted 2 m east: overlap 360 / union 440 = 0.818', () => {
    expect(outlineIoU(rect(0, 0, 20, 20), rect(2, 0, 20, 20))).toBeCloseTo(360 / 440, 2)
  })
})

describe('meanEdgeGapM', () => {
  it('a 20 m square inside a 22 m one on the same centre sits 1 m off every edge', () => {
    expect(meanEdgeGapM(rect(1, 1, 20, 20), rect(0, 0, 22, 22))).toBeCloseTo(1, 1)
  })
})

describe('outlinesMatch', () => {
  it('matches on overlap ≥ 0.85 alone: 20 m squares 1 m apart (380 / 420 = 0.905)', () => {
    expect(outlinesMatch(rect(0, 0, 20, 20), rect(1, 0, 20, 20))).toBe(true)
  })
  it('matches on a mean edge gap ≤ 1 m when the overlap is under 0.85: a 10 m square in an 11.6 m one', () => {
    // overlap 100 / 134.56 = 0.74, gap about 0.8 m
    expect(outlinesMatch(rect(0.8, 0.8, 10, 10), rect(0, 0, 11.6, 11.6))).toBe(true)
  })
  it('does not match 20 m squares 3 m apart (overlap 340 / 460 = 0.74, gap well over 1 m)', () => {
    expect(outlinesMatch(rect(0, 0, 20, 20), rect(3, 0, 20, 20))).toBe(false)
  })
})

describe('soloOutlineOk', () => {
  const pin = at(10, 10)
  it('passes a 20 × 25 m green (500 m²) around the pin, flat enough', () => {
    expect(soloOutlineOk(rect(0, 0, 20, 25), pin, 3)).toBe(true)
  })
  it('passes when no height grid gives a tilt', () => {
    expect(soloOutlineOk(rect(0, 0, 20, 25), pin, null)).toBe(true)
  })
  it('fails off the pin, without a pin, too small, too big, too steep or crossing itself', () => {
    expect(soloOutlineOk(rect(30, 0, 20, 25), pin, 3)).toBe(false)
    expect(soloOutlineOk(rect(0, 0, 20, 25), null, 3)).toBe(false)
    expect(soloOutlineOk(rect(5, 5, 10, 10), pin, 3)).toBe(false) // 100 m²
    expect(soloOutlineOk(rect(-20, -20, 50, 40), pin, 3)).toBe(false) // 2,000 m²
    expect(soloOutlineOk(rect(0, 0, 20, 25), pin, 12)).toBe(false)
    expect(soloOutlineOk([at(0, 0), at(20, 25), at(20, 0), at(0, 25)], pin, 3)).toBe(false)
  })
})

describe('sharedGreenOutline', () => {
  const ok = () => true
  const no = () => false
  it('shares the drawing that most others match, counting its players', () => {
    const a = { ring: rect(0, 0, 20, 20), at: 1 }
    // b matches both; a and c (2.2 m apart: overlap 0.80, gap 1.1 m) don't match each other.
    const b = { ring: rect(1, 0, 20, 20), at: 2 }
    const c = { ring: rect(2.2, 0, 20, 20), at: 3 }
    const far = { ring: rect(60, 0, 20, 20), at: 4 }
    const s = sharedGreenOutline([a, b, c, far], no)
    expect(s).toEqual({ ring: b.ring, players: 3 })
  })
  it('breaks a tie between equally matched drawings with the newest', () => {
    const a = { ring: rect(0, 0, 20, 20), at: 1 }
    const b = { ring: rect(1, 0, 20, 20), at: 2 }
    expect(sharedGreenOutline([a, b], no)).toEqual({ ring: b.ring, players: 2 })
  })
  it('with no matches, shares the newest drawing that passes the solo checks', () => {
    const a = { ring: rect(0, 0, 20, 20), at: 5 }
    const b = { ring: rect(60, 0, 20, 20), at: 9 }
    expect(sharedGreenOutline([a, b], (r) => r === a.ring)).toEqual({ ring: a.ring, players: 1 })
  })
  it('with two lone drawings that both pass, shares the newest', () => {
    const a = { ring: rect(0, 0, 20, 20), at: 9 }
    const b = { ring: rect(60, 0, 20, 20), at: 5 }
    expect(sharedGreenOutline([b, a], ok)).toEqual({ ring: a.ring, players: 1 })
  })
  it('never matches junk: two identical 10 km × 0.1 m slivers (1,000 m², too long) share nothing', () => {
    const sliver = rect(0, 0, 10_000, 0.1)
    expect(sharedGreenOutline([{ ring: sliver, at: 1 }, { ring: sliver, at: 2 }], ok)).toBeNull()
  })
  it('never matches two identical 2,000 m² drawings (too big for a green)', () => {
    const big = rect(0, 0, 50, 40)
    expect(sharedGreenOutline([{ ring: big, at: 1 }, { ring: big, at: 2 }], ok)).toBeNull()
  })
  it('never shares two matching drawings that both miss the pin', () => {
    const a = { ring: rect(0, 0, 20, 20), at: 1 }
    const b = { ring: rect(1, 0, 20, 20), at: 2 }
    expect(sharedGreenOutline([a, b], ok, at(100, 100))).toBeNull()
    expect(sharedGreenOutline([a, b], ok, at(10, 10))).toEqual({ ring: b.ring, players: 2 })
  })
  it('shares nothing when nothing matches and nothing passes', () => {
    expect(sharedGreenOutline([{ ring: rect(0, 0, 20, 20), at: 1 }], no)).toBeNull()
    expect(sharedGreenOutline([], ok)).toBeNull()
  })
})

describe('saneOutline', () => {
  it('passes a 20 × 25 m green; fails one longer than 100 m (101 × 5 m = 505 m²)', () => {
    expect(saneOutline(rect(0, 0, 20, 25))).toBe(true)
    expect(saneOutline(rect(0, 0, 101, 5))).toBe(false)
  })
})

describe('outlineIoU on rings far apart', () => {
  it('is 0 without rastering when the union is over 200 m wide', () => {
    expect(outlineIoU(rect(0, 0, 20, 20), rect(5_000, 0, 20, 20))).toBe(0)
  })
})

describe('playersOutline', () => {
  it('names one player plainly and counts two or more', () => {
    expect(playersOutline(1)).toBe('Player outline')
    expect(playersOutline(3)).toBe('Player outline · 3 players')
  })
})

import { describe, it, expect } from 'vitest'
import { holeScoreAfterDelete, insertedShotStart, projectShotMove, withoutShot } from './shot-edit'
import { haversineYards } from './units'

describe('projectShotMove', () => {
  const pin = { lat: 35.01, lng: -97.51 }
  const start = { lat: 35.0, lng: -97.5 }

  it('recomputes distance_to_target = round(haversine start→pin) for a full shot', () => {
    const proj = projectShotMove({ newStart: start, pin, isPutt: false })
    const expected = Math.round(haversineYards(start.lat, start.lng, pin.lat, pin.lng))
    expect(proj.distanceToTarget).toBe(expected)
    expect(proj.startLat).toBe(35.0)
    expect(proj.startLng).toBe(-97.5)
  })

  it('clears distance_to_target to null for a putt (green lie)', () => {
    const proj = projectShotMove({ newStart: start, pin, isPutt: true })
    expect(proj.distanceToTarget).toBeNull()
  })

  it('leaves distance_to_target unchanged (undefined) when there is no pin (#662)', () => {
    const proj = projectShotMove({ newStart: start, pin: null, isPutt: false })
    expect(proj.distanceToTarget).toBeUndefined()
  })

  it('a putt with no pin still clears to null (putt rule wins)', () => {
    const proj = projectShotMove({ newStart: start, pin: null, isPutt: true })
    expect(proj.distanceToTarget).toBeNull()
  })

  // `yards` south of the pin, on its meridian.
  const yardsSouth = (yards: number) => ({
    lat: pin.lat - ((yards * 0.9144) / 6371000) * (180 / Math.PI),
    lng: pin.lng,
  })

  it('a putt with a pin: putt length = start → pin in whole feet (#1096)', () => {
    // 15.6 yd = 46.8 ft → 47 (rounding the yards first would give 48).
    const proj = projectShotMove({ newStart: yardsSouth(15.6), pin, isPutt: true })
    expect(proj.puttDistanceFt).toBe(47)
  })

  it('a putt over 999 ft from the pin is a mis-mark: the length is cleared', () => {
    const proj = projectShotMove({ newStart: yardsSouth(334), pin, isPutt: true })
    expect(proj.puttDistanceFt).toBeNull()
  })

  it('leaves the putt length unchanged (undefined) for a full shot or with no pin', () => {
    expect(projectShotMove({ newStart: start, pin, isPutt: false }).puttDistanceFt).toBeUndefined()
    const noPin = projectShotMove({ newStart: start, pin: null, isPutt: true })
    expect(noPin.puttDistanceFt).toBeUndefined()
  })

  it('treats coordinate 0 as a real coordinate, not falsy', () => {
    const proj = projectShotMove({ newStart: { lat: 0, lng: 0 }, pin: { lat: 0.01, lng: 0.01 }, isPutt: false })
    expect(proj.startLat).toBe(0)
    expect(proj.startLng).toBe(0)
    expect(typeof proj.distanceToTarget).toBe('number')
    expect(proj.distanceToTarget).toBeGreaterThan(0)
  })
})

describe('insertedShotStart', () => {
  it('puts a shot inserted between two others halfway between them', () => {
    const at = insertedShotStart({ lat: 43, lng: -87 }, { lat: 43.002, lng: -87.002 }, null)
    expect(at.lat).toBeCloseTo(43.001, 9)
    expect(at.lng).toBeCloseTo(-87.001, 9)
  })

  it('puts a shot inserted after the last one 20 yd toward the pin', () => {
    // 0.001° of latitude ≈ 121.6 yd: a pin due north, well past 20 yd.
    const at = insertedShotStart({ lat: 43, lng: -87 }, null, { lat: 43.001, lng: -87 })
    expect(haversineYards(43, -87, at.lat, at.lng)).toBeCloseTo(20, 1)
    expect(at.lng).toBeCloseTo(-87, 9)
    expect(at.lat).toBeGreaterThan(43)
  })

  it('stops halfway to a pin closer than 40 yd', () => {
    const at = insertedShotStart({ lat: 43, lng: -87 }, null, { lat: 43.0002, lng: -87 })
    expect(at.lat).toBeCloseTo(43.0001, 7)
  })

  it('goes 20 yd north with no pin', () => {
    const at = insertedShotStart({ lat: 43, lng: -87 }, null, null)
    expect(haversineYards(43, -87, at.lat, at.lng)).toBeCloseTo(20, 1)
    expect(at.lat).toBeGreaterThan(43)
  })
})

describe('withoutShot (delete_shot renumber)', () => {
  const s = (id: string, hs: string, n: number) => ({ id, hole_score_id: hs, shot_number: n })
  const shots = [s('a1', 'A', 1), s('a2', 'A', 2), s('a3', 'A', 3), s('b1', 'B', 1), s('b2', 'B', 2)]

  it('drops the row and numbers the later shots on its hole down one', () => {
    expect(withoutShot(shots, 'a2')).toEqual([s('a1', 'A', 1), s('a3', 'A', 2), s('b1', 'B', 1), s('b2', 'B', 2)])
  })

  it('leaves other holes alone, even with higher numbers', () => {
    expect(withoutShot(shots, 'a1').filter((x) => x.hole_score_id === 'B')).toEqual([s('b1', 'B', 1), s('b2', 'B', 2)])
  })

  it('an unknown id changes nothing', () => {
    expect(withoutShot(shots, 'zz')).toEqual(shots)
  })
})

describe('holeScoreAfterDelete (delete_shot re-tally)', () => {
  const hs = { id: 'A', score: 5, putts: 2, penalties: 1, fairway_hit: true, gir: false }
  const full = { lie_type: 'fairway', penalty: false, ob: false }

  it('a plain shot drops one stroke', () => {
    expect(holeScoreAfterDelete(hs, full, 3)).toEqual({ ...hs, score: 4 })
  })

  it('an OB row drops two strokes and a penalty', () => {
    expect(holeScoreAfterDelete(hs, { ...full, ob: true }, 3)).toEqual({ ...hs, score: 3, penalties: 0 })
  })

  it('a putt drops a putt too', () => {
    expect(holeScoreAfterDelete(hs, { ...full, lie_type: 'green' }, 3)).toEqual({ ...hs, score: 4, putts: 1 })
  })

  it('the last shot clears fairway and green; counts floor at 0', () => {
    const r = holeScoreAfterDelete({ ...hs, score: 1, putts: 0, penalties: 0 }, { ...full, penalty: true }, 0)
    expect(r).toEqual({ ...hs, score: 0, putts: 0, penalties: 0, fairway_hit: null, gir: null })
  })
})

import { describe, expect, it } from 'vitest'
import {
  dedupeGroupKind,
  findDuplicateGroups,
  pinClaimKey,
  planCourseMerge,
  rankForKeeper,
  sameRegion,
  unclaimedHoles,
  type DedupeCourseStats,
  type DedupeHoleRow,
  type MergeHole,
} from './course-dedupe'

const hole = (courseId: string, number: number, pinLat: number, extra: Partial<MergeHole> = {}): MergeHole => ({
  id: `${courseId}-h${number}`,
  courseId,
  number,
  loopOf: null,
  scores: 0,
  hasGreenMap: false,
  pinLat,
  pinLng: -97,
  ...extra,
})

describe('planCourseMerge', () => {
  it('moves the holes the keeper lacks and remaps the ones it has, by number', () => {
    const plan = planCourseMerge({
      keeper: 'K',
      losers: ['L'],
      holes: [hole('K', 1, 35), hole('K', 2, 35.001), hole('L', 2, 35.001, { scores: 3 }), hole('L', 3, 35.002)],
      tees: [],
    })
    expect(plan.moveHoles).toEqual(['L-h3'])
    expect(plan.remapHoles).toEqual([{ from: 'L-h2', to: 'K-h2', number: 2, greenMap: false }])
    expect(plan.conflicts).toEqual([])
  })

  it('a number two losers bring goes to the first; the second remaps onto the moved hole', () => {
    const plan = planCourseMerge({
      keeper: 'K',
      losers: ['A', 'B'],
      holes: [hole('A', 5, 35), hole('B', 5, 35, { scores: 1 })],
      tees: [],
    })
    expect(plan.moveHoles).toEqual(['A-h5'])
    expect(plan.remapHoles).toEqual([{ from: 'B-h5', to: 'A-h5', number: 5, greenMap: false }])
  })

  it("moves a loser's green map only onto a keeper hole without one, once", () => {
    const plan = planCourseMerge({
      keeper: 'K',
      losers: ['A', 'B'],
      holes: [
        hole('K', 1, 35),
        hole('K', 2, 35.001, { hasGreenMap: true }),
        hole('A', 1, 35, { hasGreenMap: true }),
        hole('A', 2, 35.001, { hasGreenMap: true }),
        hole('B', 1, 35, { hasGreenMap: true }),
      ],
      tees: [],
    })
    expect(plan.remapHoles.map((r) => [r.from, r.greenMap])).toEqual([
      ['A-h1', true],
      ['A-h2', false],
      ['B-h1', false],
    ])
  })

  it('flags a same-number hole whose pin is far away and keeps its green map off the keeper', () => {
    const plan = planCourseMerge({
      keeper: 'K',
      losers: ['L'],
      holes: [hole('K', 1, 35), hole('L', 1, 35.01, { scores: 2, hasGreenMap: true })],
      tees: [],
    })
    expect(plan.conflicts).toEqual([{ holeId: 'L-h1', number: 1, reason: 'far', metres: 1113, scores: 2 }])
    expect(plan.remapHoles[0]?.greenMap).toBe(false)
  })

  it('flags a real hole landing on a keeper loop repeat', () => {
    const plan = planCourseMerge({
      keeper: 'K',
      losers: ['L'],
      holes: [hole('K', 10, 35, { loopOf: 'K-h1' }), hole('L', 10, 35)],
      tees: [],
    })
    expect(plan.conflicts.map((c) => c.reason)).toEqual(['loop'])
  })

  it('maps a tee colour the keeper has and moves the rest, clearing a second primary', () => {
    const plan = planCourseMerge({
      keeper: 'K',
      losers: ['A', 'B'],
      holes: [],
      tees: [
        { id: 'k-white', courseId: 'K', color: 'White', isPrimary: true },
        { id: 'a-white', courseId: 'A', color: 'White', isPrimary: true },
        { id: 'a-blue', courseId: 'A', color: 'Blue', isPrimary: false },
        { id: 'b-blue', courseId: 'B', color: 'Blue', isPrimary: false },
        { id: 'b-red', courseId: 'B', color: 'Red', isPrimary: true },
      ],
    })
    expect(plan.remapTees).toEqual([
      { from: 'a-white', to: 'k-white' },
      { from: 'b-blue', to: 'a-blue' },
    ])
    expect(plan.moveTees).toEqual([
      { id: 'a-blue', clearPrimary: false },
      { id: 'b-red', clearPrimary: true },
    ])
  })

  it('keeps a moved primary when the keeper has none', () => {
    const plan = planCourseMerge({
      keeper: 'K',
      losers: ['A'],
      holes: [],
      tees: [{ id: 'a-red', courseId: 'A', color: 'Red', isPrimary: true }],
    })
    expect(plan.moveTees).toEqual([{ id: 'a-red', clearPrimary: false }])
  })
})

const course = (id: string, name: string, lat: number | null = 35, lng: number | null = -97) => ({
  id,
  name,
  externalId: `osm_way_${id}`,
  state: 'OK',
  lat,
  lng,
})
const holesAt = (courseId: string, n: number, lat0 = 35): DedupeHoleRow[] =>
  Array.from({ length: n }, (_, i) => ({
    courseId,
    number: i + 1,
    pinLat: lat0 + i * 0.001,
    pinLng: -97,
    teeLat: null,
    teeLng: null,
  }))

describe('findDuplicateGroups', () => {
  it('joins two rows carrying the same holes under similar names', () => {
    const g = findDuplicateGroups(
      [course('a', 'Erin Hills'), course('b', 'Erin Hills Golf Course')],
      [...holesAt('a', 18), ...holesAt('b', 18)],
    )
    expect(g).toEqual([{ members: ['a', 'b'], signals: ['name', 'pin'], differentPairs: 0 }])
  })

  it('leaves North and South apart even when they share holes', () => {
    const g = findDuplicateGroups(
      [course('a', 'Cherokee North', 35, -97), course('b', 'Cherokee South', 35.5, -97)],
      [...holesAt('a', 9), ...holesAt('b', 9)],
    )
    expect(g).toEqual([])
  })

  it('joins same-name rows within 2 km, not 5 km apart', () => {
    const g = findDuplicateGroups(
      [course('a', 'Pecan Plantation'), course('b', 'Pecan Plantation CC', 35.01), course('c', 'Pecan Plantation', 35.05)],
      [],
    )
    expect(g).toEqual([{ members: ['a', 'b'], signals: ['name'], differentPairs: 0 }])
  })

  it('places a row with no centroid by its holes', () => {
    const g = findDuplicateGroups(
      [course('a', 'Lake Hefner North'), course('b', 'Lake Hefner North', null, null)],
      holesAt('b', 3, 35.002),
    )
    expect(g).toEqual([{ members: ['a', 'b'], signals: ['name'], differentPairs: 0 }])
  })

  it('counts North and South joined through a third row as different courses', () => {
    // Both listings carry the club's OSM holes; the club row joins them.
    const g = findDuplicateGroups(
      [course('club', 'Wilmington CC'), course('n', 'North at Wilmington CC'), course('s', 'South at Wilmington CC')],
      [...holesAt('club', 18), ...holesAt('n', 18), ...holesAt('s', 18)],
    )
    expect(g.map((x) => [x.members, x.differentPairs])).toEqual([[['club', 'n', 's'], 1]])
  })

  it('does not trust a name match the shared holes call different courses', () => {
    // A 1-hole "Practice Ground" row (junk) holding the course's hole 1.
    const g = findDuplicateGroups(
      [course('a', 'Practice Ground'), course('b', 'Practice Ground Golf')],
      [...holesAt('a', 1), ...holesAt('b', 18)],
    )
    expect(g).toEqual([])
  })
})

const stats = (id: string, over: Partial<DedupeCourseStats>): DedupeCourseStats => ({
  id,
  name: 'X Golf',
  externalId: null,
  state: null,
  lat: 0,
  lng: 0,
  createdAt: '2026-01-01',
  facilityId: null,
  holes: 0,
  rounds: 0,
  holeScores: 0,
  userTees: 0,
  playerOutlines: 0,
  grids: 0,
  ...over,
})

describe('rankForKeeper', () => {
  it('rounds beat grids, grids beat holes, holes beat an OSM id', () => {
    const r = rankForKeeper([
      stats('osm', { externalId: 'osm_way_1', holes: 18 }),
      stats('more', { holes: 27 }),
      stats('grids', { grids: 9, holes: 9 }),
      stats('played', { rounds: 1 }),
    ])
    expect(r.map((c) => c.id)).toEqual(['played', 'grids', 'more', 'osm'])
  })

  it('between two played copies, the one with more grids wins (Rainbow Curve rule)', () => {
    const r = rankForKeeper([stats('a', { rounds: 1, holes: 18 }), stats('b', { rounds: 1, holes: 18, grids: 18 })])
    expect(r[0]?.id).toBe('b')
  })
})

describe('dedupeGroupKind / sameRegion', () => {
  it('names the group kind', () => {
    expect(dedupeGroupKind([{ holes: 0 }, { holes: 0 }], ['name'])).toBe('empty-stubs')
    expect(dedupeGroupKind([{ holes: 18 }, { holes: 18 }], ['pin'])).toBe('same-holes')
    expect(dedupeGroupKind([{ holes: 9 }, { holes: 9 }], ['name'])).toBe('split-holes')
    expect(dedupeGroupKind([{ holes: 18 }, { holes: 0 }], ['name'])).toBe('stub+holed')
  })

  it('lets Australian spellings and AU tiles through, refuses other states', () => {
    expect(sameRegion(['VIC', 'AU-SE'])).toBe(true)
    expect(sameRegion(['NSW', 'New South Wales', null])).toBe(true)
    expect(sameRegion(['OK', 'OK', ''])).toBe(true)
    expect(sameRegion(['FL', 'GA'])).toBe(false)
    expect(sameRegion(['Capital Region', 'SE'])).toBe(false)
  })
})

describe('unclaimedHoles', () => {
  it("drops a hole whose pin is on another course's hole, keeps own and pinless ones", () => {
    const claims = new Map([
      [pinClaimKey(35.1234561, -97.1), 'other'],
      [pinClaimKey(35.2, -97.2), 'me'],
    ])
    const holes = [
      { n: 1, pinLat: 35.123456, pinLng: -97.1 },
      { n: 2, pinLat: 35.2, pinLng: -97.2 },
      { n: 3, pinLat: null, pinLng: null },
      { n: 4, pinLat: 35.3, pinLng: -97.3 },
    ]
    expect(unclaimedHoles(holes, 'me', claims).map((h) => h.n)).toEqual([2, 3, 4])
  })
})

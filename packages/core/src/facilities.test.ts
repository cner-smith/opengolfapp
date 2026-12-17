import { describe, expect, it, vi } from 'vitest'
import { courseDistanceYards, courseResultLine, nearestCourses, resolveFacilityResults, splitMayBeClosed } from './facilities'

interface Course {
  id: string
  facility_id?: string | null
}
interface Facility {
  id: string
  name: string
}

describe('resolveFacilityResults', () => {
  it('returns all rows as standalone and never calls the fetcher when no unit has a facility_id', async () => {
    const localRows: Course[] = [{ id: 'c1' }, { id: 'c2', facility_id: null }]
    const fetcher = vi.fn(async () => [] as Facility[])

    const { standalone, facilities } = await resolveFacilityResults(
      localRows,
      [],
      fetcher,
    )

    expect(standalone).toEqual(localRows)
    expect(facilities).toEqual([])
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('fetches + merges a unit whose facility is not in facilitiesByName', async () => {
    const localRows: Course[] = [{ id: 'c1', facility_id: 'f1' }]
    const f1: Facility = { id: 'f1', name: 'Lake Hefner Golf Club' }
    const fetcher = vi.fn(async (ids: string[]) => {
      expect(ids).toEqual(['f1'])
      return [f1]
    })

    const { standalone, facilities } = await resolveFacilityResults(
      localRows,
      [],
      fetcher,
    )

    expect(standalone).toEqual([])
    expect(facilities).toEqual([f1])
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('dedupes a facility that appears in both facilitiesByName and the fetched-by-unit set', async () => {
    const localRows: Course[] = [{ id: 'c1', facility_id: 'f1' }]
    const f1: Facility = { id: 'f1', name: 'Lake Hefner Golf Club' }
    const fetcher = vi.fn(async () => [f1])

    const { facilities } = await resolveFacilityResults(localRows, [f1], fetcher)

    expect(facilities).toEqual([f1])
  })

  it('returns empty standalone + facilities for empty input', async () => {
    const fetcher = vi.fn(async () => [] as Facility[])

    const { standalone, facilities } = await resolveFacilityResults(
      [],
      [],
      fetcher,
    )

    expect(standalone).toEqual([])
    expect(facilities).toEqual([])
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('splitMayBeClosed (#1508)', () => {
  it('puts courses with a closed reason last and keeps the search order in each part', () => {
    const rows = [
      { id: 'a', closed_reason: 'photo 2025-08: 16 of 18 greens look like rough' },
      { id: 'b', closed_reason: null },
      { id: 'c' },
      { id: 'd', closed_reason: 'osm: disused:leisure=golf_course' },
      { id: 'e', closed_reason: '' },
    ]
    const { open, mayBeClosed } = splitMayBeClosed(rows)
    expect(open.map((c) => c.id)).toEqual(['b', 'c', 'e'])
    expect(mayBeClosed.map((c) => c.id)).toEqual(['a', 'd'])
  })
})

describe('courseResultLine', () => {
  const okc = { lat: 35.5675, lng: -97.5878 }
  it('leads with the distance, then the place and the mapped holes', () => {
    const c = { city: 'Oklahoma City', state: 'OK', lat: 35.5675, lng: -97.5578, hole_count: 18 }
    expect(courseResultLine(c, okc, 'yards')).toEqual({ distance: '1.7 mi', detail: 'Oklahoma City, OK · 18 holes' })
    expect(courseResultLine(c, okc, 'meters').distance).toBe('2.7 km')
  })
  it('rounds far courses to whole units', () => {
    expect(courseResultLine({ lat: 36.15, lng: -95.99, hole_count: 18 }, okc, 'yards').distance).toBe('98 mi')
  })
  it('tells same-named rows apart without a place', () => {
    expect(courseResultLine({ hole_count: 18 }, null, 'yards')).toEqual({ distance: null, detail: 'Holes mapped: 18' })
    expect(courseResultLine({ hole_count: null }, null, 'yards')).toEqual({ distance: null, detail: 'No hole map' })
    expect(courseResultLine({ city: 'Tulsa', hole_count: 0 }, null, 'yards').detail).toBe('Tulsa · No hole map')
  })
  it('has no distance without both positions', () => {
    expect(courseDistanceYards({ lat: null, lng: null }, okc)).toBeNull()
    expect(courseDistanceYards({ lat: 1, lng: 1 }, null)).toBeNull()
  })
})

describe('nearestCourses', () => {
  it('keeps the closest n with a position, closest first', () => {
    const from = { lat: 35.5, lng: -97.5 }
    const rows = [
      { id: 'far', lat: 35.9, lng: -97.5 },
      { id: 'none', lat: null, lng: null },
      { id: 'near', lat: 35.51, lng: -97.5 },
      { id: 'mid', lat: 35.6, lng: -97.5 },
    ]
    expect(nearestCourses(rows, from, 2).map((c) => c.id)).toEqual(['near', 'mid'])
  })
})

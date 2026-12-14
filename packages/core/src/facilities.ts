import type { DistanceUnit } from './types'
import { haversineYards } from './units'

// Shared facility-first search merge logic. Both web (useCourses.ts) and
// mobile (round/new.tsx) run the same local-course search and need to:
// split local rows into standalone courses (no facility_id) vs. facility
// units, then re-anchor those units to their facility so a search hit on
// a unit's own name (e.g. "Lake Hefner South") still surfaces the parent
// facility card ("Lake Hefner Golf Club") even when the name-search
// against `facilities` didn't match it directly. Kept generic + pure so
// it doesn't depend on either platform's Supabase client wiring — callers
// inject their own facility-by-ids fetcher.

/**
 * Splits local course rows into standalone courses (no facility) and the
 * deduped set of facilities their units belong to, re-anchored via the
 * provided fetcher so a unit that matched by its own name still surfaces
 * its facility card.
 */
export async function resolveFacilityResults<
  C extends { facility_id?: string | null },
  F extends { id: string },
>(
  localRows: C[],
  facilitiesByName: F[],
  fetchFacilitiesByIds: (ids: string[]) => Promise<F[]>,
): Promise<{ standalone: C[]; facilities: F[] }> {
  const standalone = localRows.filter((c) => !c.facility_id)
  const unitFacilityIds = [
    ...new Set(
      localRows.filter((c) => c.facility_id).map((c) => c.facility_id as string),
    ),
  ]
  const byUnit = unitFacilityIds.length
    ? await fetchFacilitiesByIds(unitFacilityIds)
    : []
  const seen = new Set<string>()
  const facilities = [...facilitiesByName, ...byUnit].filter((f) =>
    seen.has(f.id) ? false : (seen.add(f.id), true),
  )
  return { standalone, facilities }
}

/** The search line under a course with a closed reason (#1508); the same words on web and mobile. */
export const MAY_BE_CLOSED = 'May be closed'

/**
 * Search results split for listing (#1508): courses that may be closed (a
 * closed reason is set) go last, after every other result; each part keeps
 * the search's order. Nothing is dropped: a closed course stays findable.
 */
export function splitMayBeClosed<C extends { closed_reason?: string | null }>(
  rows: C[],
): { open: C[]; mayBeClosed: C[] } {
  return {
    open: rows.filter((c) => !c.closed_reason),
    mayBeClosed: rows.filter((c) => !!c.closed_reason),
  }
}

interface ResultCourse {
  city?: string | null
  state?: string | null
  lat?: number | null
  lng?: number | null
  hole_count?: number | null
}

const YARDS_PER_MILE = 1760

/** Yards from the phone to a course, when both are known. */
export function courseDistanceYards(c: ResultCourse, from: { lat: number; lng: number } | null): number | null {
  if (!from || c.lat == null || c.lng == null) return null
  return haversineYards(from.lat, from.lng, c.lat, c.lng)
}

/** The `n` courses nearest `from`, closest first (the empty search box's
 *  'Near you', #1665). Courses without a position are left out. */
export function nearestCourses<C extends ResultCourse>(rows: C[], from: { lat: number; lng: number }, n = 3): C[] {
  return rows
    .map((c) => ({ c, d: courseDistanceYards(c, from) }))
    .filter((x): x is { c: C; d: number } => x.d != null)
    .sort((a, b) => a.d - b.d)
    .slice(0, n)
    .map((x) => x.c)
}

/**
 * A course search row's second line (#1656), so two same-named courses always
 * differ in what the player will get: distance from the phone when known
 * ('2.1 mi', '3.4 km'), then the place, then the mapped holes ('18 holes').
 * Without a place: 'Holes mapped: 18' or 'No hole map'.
 */
export function courseResultLine(
  c: ResultCourse,
  from: { lat: number; lng: number } | null,
  unit: DistanceUnit,
): { distance: string | null; detail: string } {
  const yards = courseDistanceYards(c, from)
  let distance: string | null = null
  if (yards != null) {
    const n = unit === 'meters' ? (yards * 0.9144) / 1000 : yards / YARDS_PER_MILE
    distance = `${n < 10 ? n.toFixed(1) : Math.round(n)} ${unit === 'meters' ? 'km' : 'mi'}`
  }
  const place = [c.city, c.state].filter((s) => !!s).join(', ')
  const holes = c.hole_count ? c.hole_count : 0
  const detail = place
    ? [place, holes ? `${holes} holes` : 'No hole map'].join(' · ')
    : holes ? `Holes mapped: ${holes}` : 'No hole map'
  return { distance, detail }
}

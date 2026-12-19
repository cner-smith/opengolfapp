// OSM Overpass — per-state HOLE GEOMETRY.
//
// The course-discovery crawl (osm-fetcher.ts) is centroid-only and the
// OpenGolfAPI enrich pass gives par/handicap but no coordinates — so courses
// land with at most flat par rows and no hole shapes. OSM actually carries
// golf=hole / golf=tee / golf=green features for mapped courses; this pass
// fetches them, assigns each hole to its nearest course, and writes real
// per-hole tee/green coordinates (+ par) into the holes table.
//
// Assignment is nearest-course-centroid within a radius — robust for isolated
// courses, imperfect for adjacent multi-course facilities (see #267). Runs are
// idempotent: courses that already have hole geometry are skipped, so it never
// clobbers hand-curated data and is safe to re-run / resume. Rows merged into
// another course (merged_into) aren't read, and a hole whose pin is already on
// another course is not written again.
import { inferParFromYards, osmGreenMap, unclaimedHoles } from '@oga/core'
import {
  OSM_DELAY_MS,
  OVERPASS_ENDPOINTS,
  STATE_BBOX,
  asInt,
  haversineMeters,
  overpassRemarkError,
  sleep,
} from './util'
import {
  fetchCoursesWithHoleGeometry,
  fetchCourseGeoForState,
  fetchGreenMaps,
  fetchHolesForGreens,
  fetchPinClaims,
  getCrawlState,
  setCrawlState,
  upsertGreenMaps,
  upsertHoleGeometry,
  type GreenMapRow,
} from './db-writer'
import type { CourseGeo, OgaHoleGeo, OverpassGeomElement, OverpassGeomResponse } from './types'

export interface Pt {
  lat: number
  lng: number
}
export interface HoleWay {
  ref: number
  par: number | null
  first: Pt
  last: Pt
  centroid: Pt
}
export interface HoleFeatures {
  holeWays: HoleWay[]
  /** Centroids of golf=green ways: what the pin snaps to. */
  greens: Pt[]
  tees: Pt[]
  /** Every OSM green as its outer ways (one for a closed way), relations included (#1374). */
  greenOutlines: { centroid: Pt; ways: Pt[][] }[]
}

const HOLE_TO_COURSE_MAX_M = 1500 // a hole must be within this of a course centroid to attach
const SNAP_M = 45 // snap a hole endpoint to an explicit golf=tee/green feature within this
const ON_GREEN_M = 15 // an endpoint this close to a green centroid is on that green

function geomCentroid(geom: { lat: number; lon: number }[]): Pt {
  let lat = 0
  let lng = 0
  for (const n of geom) {
    lat += n.lat
    lng += n.lon
  }
  return { lat: lat / geom.length, lng: lng / geom.length }
}

function nearest(pt: Pt, arr: Pt[]): { d: number; pt: Pt | null } {
  let best = Infinity
  let bestPt: Pt | null = null
  for (const c of arr) {
    const d = haversineMeters(pt.lat, pt.lng, c.lat, c.lng)
    if (d < best) {
      best = d
      bestPt = c
    }
  }
  return { d: best, pt: bestPt }
}

export function parseHoleFeatures(elements: OverpassGeomElement[]): HoleFeatures {
  const holeWays: HoleWay[] = []
  const greens: Pt[] = []
  const tees: Pt[] = []
  const greenOutlines: HoleFeatures['greenOutlines'] = []
  const toPts = (g: { lat: number; lon: number }[]) => g.map((n) => ({ lat: n.lat, lng: n.lon }))
  for (const el of elements) {
    const tags = el.tags ?? {}
    const golf = tags['golf']
    if (golf === 'hole' && el.geometry && el.geometry.length >= 2) {
      const ref = asInt(tags['ref'])
      // holes.number CHECK is 1..18; skip unnumbered holes and the 19-27 refs
      // some 27-hole facilities use (we can't map those to a single 18 here).
      if (ref == null || ref < 1 || ref > 18) continue
      const g = el.geometry
      holeWays.push({
        ref,
        par: asInt(tags['par']) ?? null,
        first: { lat: g[0].lat, lng: g[0].lon },
        last: { lat: g[g.length - 1].lat, lng: g[g.length - 1].lon },
        centroid: geomCentroid(g),
      })
    } else if (golf === 'green' && el.type === 'way' && el.geometry && el.geometry.length > 0) {
      greens.push(geomCentroid(el.geometry))
      greenOutlines.push({ centroid: geomCentroid(el.geometry), ways: [toPts(el.geometry)] })
    } else if (golf === 'green' && el.type === 'relation' && tags['type'] === 'multipolygon') {
      // Not a snap target: the pin keeps snapping to way greens only, as before.
      const outer = (el.members ?? []).filter((m) => m.role === 'outer' && m.geometry && m.geometry.length > 0)
      if (outer.length > 0) {
        greenOutlines.push({ centroid: geomCentroid(outer.flatMap((m) => m.geometry!)), ways: outer.map((m) => toPts(m.geometry!)) })
      }
    } else if (golf === 'tee') {
      if (el.geometry && el.geometry.length > 0) tees.push(geomCentroid(el.geometry))
      else if (el.lat != null && el.lon != null) tees.push({ lat: el.lat, lng: el.lon })
    }
  }
  return { holeWays, greens, tees, greenOutlines }
}

// One Overpass query per state for all golf hole/green/tee geometry, with the
// same endpoint-cycle + backoff sweep the course crawl uses.
export async function fetchHoleFeaturesInState(state: string): Promise<HoleFeatures> {
  const bbox = STATE_BBOX[state]
  if (!bbox) throw new Error(`OSM bbox not configured for state "${state}".`)
  const [s, w, n, e] = bbox
  const q = `
[out:json][timeout:180];
(
  way["golf"="hole"](${s},${w},${n},${e});
  way["golf"="green"](${s},${w},${n},${e});
  relation["golf"="green"]["type"="multipolygon"](${s},${w},${n},${e});
  node["golf"="tee"](${s},${w},${n},${e});
  way["golf"="tee"](${s},${w},${n},${e});
);
out geom;
`.trim()

  const BACKOFFS_MS = [5_000, 15_000, 45_000]
  let lastErr: Error | null = null
  for (let attempt = 0; attempt <= BACKOFFS_MS.length; attempt++) {
    for (const endpoint of OVERPASS_ENDPOINTS) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'oga-course-crawler/0.1 (https://github.com/cner-smith/opengolfapp)',
          },
          body: 'data=' + encodeURIComponent(q),
        })
        if (!res.ok) {
          lastErr = new Error(`${endpoint} ${res.status}`)
          continue
        }
        const data = (await res.json()) as OverpassGeomResponse
        const aborted = overpassRemarkError(data.remark)
        if (aborted) {
          lastErr = aborted
          continue
        }
        return parseHoleFeatures(data.elements)
      } catch (err) {
        lastErr = err as Error
      }
      await sleep(500)
    }
    const backoff = BACKOFFS_MS[attempt]
    const retryNote = backoff == null ? 'no retries left' : `retry in ${backoff / 1000}s`
    console.warn(
      `[osm-holes:${state}] all Overpass endpoints failed (last: ${lastErr?.message ?? 'unknown'}) — ${retryNote}`,
    )
    if (backoff == null) break
    await sleep(backoff)
  }
  throw lastErr ?? new Error('Overpass hole query failed')
}

// Assign each hole way to its nearest course centroid (within radius), keeping
// the nearest hole per ref, then build numbered holes with oriented geometry.
export function buildHolesForCourses(courses: CourseGeo[], f: HoleFeatures): Map<string, OgaHoleGeo[]> {
  // course id -> ref -> { hole way, distance to that course }
  const byCourse = new Map<string, Map<number, { hw: HoleWay; d: number }>>()
  for (const hw of f.holeWays) {
    let bestI = -1
    let bestD = Infinity
    for (let i = 0; i < courses.length; i++) {
      const d = haversineMeters(hw.centroid.lat, hw.centroid.lng, courses[i].lat, courses[i].lng)
      if (d < bestD) {
        bestD = d
        bestI = i
      }
    }
    if (bestI < 0 || bestD > HOLE_TO_COURSE_MAX_M) continue
    const courseId = courses[bestI].id
    let refs = byCourse.get(courseId)
    if (!refs) {
      refs = new Map()
      byCourse.set(courseId, refs)
    }
    const existing = refs.get(hw.ref)
    if (!existing || bestD < existing.d) refs.set(hw.ref, { hw, d: bestD })
  }

  const out = new Map<string, OgaHoleGeo[]>()
  for (const [courseId, refs] of byCourse) {
    const holes = [...refs.values()].map(({ hw }) => buildOrientedHole(hw, f))
    holes.sort((a, b) => a.number - b.number)
    if (holes.length > 0) out.set(courseId, holes)
  }
  return out
}

// Build one numbered hole from a hole way. OSM draws golf=hole from the tee to
// the pin, so the way's direction is trusted (#905): the old rule — whichever
// endpoint is nearer a green ANYWHERE is the pin — flipped correct ways,
// because a tee usually sits beside the previous hole's green. Flip only when
// the first node is on a green and the last is nowhere near one. Each end then snaps to an
// explicit golf=tee/green feature when one sits on it. Shared by the
// nearest-centroid osm-holes pass and the containment-based completion pass.
export function buildOrientedHole(hw: HoleWay, f: HoleFeatures): OgaHoleGeo {
  const reversed = nearest(hw.first, f.greens).d < ON_GREEN_M && nearest(hw.last, f.greens).d > SNAP_M
  const greenEnd = reversed ? hw.first : hw.last
  const teeEnd = reversed ? hw.last : hw.first
  const ng = nearest(greenEnd, f.greens)
  const nt = nearest(teeEnd, f.tees)
  const pin = ng.pt && ng.d < SNAP_M ? ng.pt : greenEnd
  const tee = nt.pt && nt.d < SNAP_M ? nt.pt : teeEnd
  const yards = Math.round(haversineMeters(tee.lat, tee.lng, pin.lat, pin.lng) * 1.09361)
  // No par tag: infer it from the length and say so, instead of a silent 4
  // (#912). holes.par CHECK is 3..6 — clamp the occasional out-of-range OSM
  // par (pitch-and-putt 2s, mistagged 7s) rather than failing the whole batch.
  const par = hw.par != null ? Math.min(6, Math.max(3, hw.par)) : inferParFromYards(yards)
  return {
    number: hw.ref,
    par,
    parSource: hw.par != null ? 'osm' : 'inferred',
    yards: yards > 0 ? yards : undefined,
    teeLat: +tee.lat.toFixed(6),
    teeLng: +tee.lng.toFixed(6),
    pinLat: +pin.lat.toFixed(6),
    pinLng: +pin.lng.toFixed(6),
    greenEnd,
  }
}

// A green is < 100 m across, so one whose centroid is over 300 m from the hole's end
// can't contain it or be within 30 m of it. Cuts a state's thousands of greens to a few.
const GREEN_SEARCH_M = 300

interface GreenCounts {
  holes: number
  matched: number
  flagged: number
  noGreen: number
  keptOtherSource: number
  unchanged: number
}

// Write each hole's OSM green outline to green_maps (#1374), on every course this pass
// matched, including the ones whose holes it skips: green_maps is a separate table, so
// a curated course's holes stay untouched. Holes this pass writes match on the hole way's
// green end. Skipped courses match on their stored pin only: their hand-set numbers may not
// be OSM's refs, so a way picked by number could carry a neighbouring hole's green.
// Never replaces a 'model' or 'manual' outline, and leaves an unchanged OSM outline (and
// any offline flag on it) alone; osm-import's upsertOsmGreenMaps applies the same rule.
// Courses hidden as closed (courses.closed_hides_greens, #1508) are skipped: fetchHolesForGreens doesn't read their holes.
// dryRun reads only and returns the counts.
export async function writeGreenMaps(
  map: Map<string, OgaHoleGeo[]>,
  written: Set<string>,
  f: HoleFeatures,
  dryRun: boolean,
): Promise<GreenCounts> {
  const counts: GreenCounts = { holes: 0, matched: 0, flagged: 0, noGreen: 0, keptOtherSource: 0, unchanged: 0 }
  const courseIds = [...map.keys()]
  // Dry run: courses the pass would write have no hole rows yet, so read their holes from OSM.
  const dbHoles = await fetchHolesForGreens(dryRun ? courseIds.filter((id) => !written.has(id)) : courseIds)
  const targets: { holeId: string | null; courseId: string; number: number; pin: Pt | null }[] = dbHoles.map((h) => ({
    holeId: h.id,
    courseId: h.course_id,
    number: h.number,
    pin: h.pin_lat != null && h.pin_lng != null ? { lat: h.pin_lat, lng: h.pin_lng } : null,
  }))
  if (dryRun) {
    for (const id of written) {
      for (const h of map.get(id) ?? []) {
        targets.push({ holeId: null, courseId: id, number: h.number, pin: h.pinLat != null && h.pinLng != null ? { lat: h.pinLat, lng: h.pinLng } : null })
      }
    }
  }

  let existing = new Map<string, { outline: string; outline_source: string }>()
  const ids = targets.flatMap((t) => (t.holeId ? [t.holeId] : []))
  try {
    existing = await fetchGreenMaps(ids)
  } catch (err) {
    if (!dryRun) throw err
    console.warn(`  [dry-run] ${(err as Error).message}; counting as no existing rows`)
  }

  const rows: GreenMapRow[] = []
  for (const t of targets) {
    counts.holes++
    const greenEnd = written.has(t.courseId)
      ? (map.get(t.courseId)?.find((h) => h.number === t.number)?.greenEnd ?? null)
      : null
    const anchor = greenEnd ?? t.pin
    const near = anchor
      ? f.greenOutlines
          .filter((g) => haversineMeters(anchor.lat, anchor.lng, g.centroid.lat, g.centroid.lng) < GREEN_SEARCH_M)
          .map((g) => g.ways)
      : []
    const got = osmGreenMap(near, greenEnd, t.pin)
    if (!got) {
      counts.noGreen++
      continue
    }
    counts.matched++
    if (got.flagged) counts.flagged++
    const prev = t.holeId ? existing.get(t.holeId) : undefined
    if (prev && prev.outline_source !== 'osm') {
      counts.keptOtherSource++
      continue
    }
    if (prev && prev.outline === got.outline) {
      counts.unchanged++
      continue
    }
    if (t.holeId) {
      rows.push({
        hole_id: t.holeId,
        outline: got.outline,
        area_m2: Math.round(got.areaM2 * 10) / 10,
        outline_source: 'osm',
        outline_score: null,
        outline_flagged: got.flagged,
        outline_flag_reason: got.flagReason,
      })
    }
  }
  if (!dryRun) await upsertGreenMaps(rows)
  return counts
}

export async function crawlOsmHoles(
  states: string[],
  force: boolean,
  limit: number | null,
  dryRun: boolean,
): Promise<void> {
  let totalCourses = 0
  let totalHoles = 0
  for (const state of states) {
    const crawlId = `osm-holes:state:${state}`
    const prev = await getCrawlState(crawlId)
    if (prev?.status === 'done' && !force && !dryRun) {
      console.log(`[osm-holes:${state}] skip — already done (${prev.items_processed} courses)`)
      continue
    }
    if (!dryRun) await setCrawlState(crawlId, { status: 'in_progress', errorMessage: null })
    try {
      const courses = await fetchCourseGeoForState(state)
      if (courses.length === 0) {
        console.log(`[osm-holes:${state}] no courses with coords — skip`)
        if (!dryRun) await setCrawlState(crawlId, { status: 'done', itemsProcessed: 0, errorMessage: null })
        await sleep(OSM_DELAY_MS)
        continue
      }
      console.log(
        `[osm-holes:${state}] ${courses.length} courses; querying Overpass for hole geometry…`,
      )
      const features = await fetchHoleFeaturesInState(state)
      console.log(
        `[osm-holes:${state}] OSM features: ${features.holeWays.length} holes, ${features.greenOutlines.length} greens (${features.greenOutlines.length - features.greens.length} multipolygon), ${features.tees.length} tees`,
      )
      const map = buildHolesForCourses(courses, features)
      // Never clobber courses that already carry hole geometry.
      const skip = await fetchCoursesWithHoleGeometry([...map.keys()], `osm-holes:${state}`)
      // Nor hand a course a hole another course already carries (same pin).
      const claims = await fetchPinClaims(courses.map((c) => c.id))
      let entries = [...map.entries()]
        .filter(([id]) => !skip.has(id))
        .map(([id, holes]): [string, OgaHoleGeo[]] => [id, unclaimedHoles(holes, id, claims)])
        .filter(([, holes]) => holes.length > 0)
      for (const [id, holes] of entries) map.set(id, holes)
      if (limit != null) entries = entries.slice(0, limit)
      if (dryRun) {
        const g = await writeGreenMaps(map, new Set(entries.map(([id]) => id)), features, true)
        console.log(
          `[osm-holes:${state}] [dry-run] would write ${entries.length} courses' holes (${skip.size} skipped: already had geometry)\n` +
            `  green_maps: ${g.holes} holes on ${map.size} courses — ${g.matched} with an outline (${g.flagged} flagged: nearest within 30 m), ` +
            `${g.noGreen} with none; ${g.keptOtherSource} keep a model/manual outline, ${g.unchanged} unchanged`,
        )
        await sleep(OSM_DELAY_MS)
        continue
      }
      let stateCourses = 0
      let stateHoles = 0
      for (const [courseId, holes] of entries) {
        await upsertHoleGeometry(courseId, holes)
        stateCourses++
        stateHoles += holes.length
        if (stateCourses % 50 === 0) {
          console.log(`[osm-holes:${state}] ${stateCourses}/${entries.length} courses written`)
          await setCrawlState(crawlId, { itemsProcessed: stateCourses })
        }
      }
      const g = await writeGreenMaps(map, new Set(entries.map(([id]) => id)), features, false)
      console.log(
        `[osm-holes:${state}] green_maps: ${g.matched - g.keptOtherSource - g.unchanged} written (${g.flagged} flagged), ` +
          `${g.noGreen} holes with no green, ${g.keptOtherSource} kept a model/manual outline, ${g.unchanged} unchanged`,
      )
      await setCrawlState(crawlId, {
        status: 'done',
        itemsProcessed: stateCourses,
        errorMessage: null,
      })
      console.log(
        `[osm-holes:${state}] done — ${stateCourses} courses, ${stateHoles} holes written (${skip.size} skipped: already had geometry)`,
      )
      totalCourses += stateCourses
      totalHoles += stateHoles
    } catch (err) {
      console.error(`[osm-holes:${state}] fatal: ${(err as Error).message}`)
      if (!dryRun) await setCrawlState(crawlId, { status: 'error', errorMessage: (err as Error).message })
    }
    // Always pause between states — Overpass is shared, rate-limit-sensitive.
    await sleep(OSM_DELAY_MS)
  }
  console.log(`\nosm-holes complete: ${totalCourses} courses, ${totalHoles} holes written`)
}

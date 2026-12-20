// The green turned to the player's line (#1380): metres right (x) and forward
// (y, away from the player) of an origin, with the flat-earth step pinSheet uses.
import type { GeoPoint } from '../shot-dispersion-geo.ts'
import { bearingDegrees, haversineYards, YARDS_TO_METERS } from '../units.ts'
import { outlineCrossesItself, pointInRing, ringAreaM2 } from '../green-outline.ts'
import { GREEN_CELL_M, type GreenGrid } from './codec.ts'
import { pinSheet } from './pin-sheet.ts'
import { decodePolyline } from './polyline.ts'

const M_PER_DEG = 111_320

export interface GreenFrame {
  toLocal: (p: GeoPoint) => { x: number; y: number }
  toGeo: (x: number, y: number) => GeoPoint
}

/** `approachDeg` is the compass bearing the player travels toward the green. */
export function greenFrame(origin: GeoPoint, approachDeg: number): GreenFrame {
  const kx = M_PER_DEG * Math.cos((origin.lat * Math.PI) / 180)
  const b = (approachDeg * Math.PI) / 180
  const fx = Math.sin(b)
  const fy = Math.cos(b)
  return {
    toLocal: (p) => {
      const e = (p.lng - origin.lng) * kx
      const n = (p.lat - origin.lat) * M_PER_DEG
      return { x: e * fy - n * fx, y: e * fx + n * fy }
    },
    toGeo: (x, y) => ({ lat: origin.lat + (-x * fx + y * fy) / M_PER_DEG, lng: origin.lng + (x * fy + y * fx) / kx }),
  }
}

/** A point on a green grid, `eastM` and `southM` from the centre of cell (0,0) at (lng0, lat0). */
export function gridPointGeo(lng0: number, lat0: number, eastM: number, southM: number): GeoPoint {
  return { lat: lat0 - southM / M_PER_DEG, lng: lng0 + eastM / (M_PER_DEG * Math.cos((lat0 * Math.PI) / 180)) }
}

/** The mean of the outline's corners (a closing point counted once): the point the view turns on. */
export function greenMiddle(outline: GeoPoint[]): GeoPoint {
  const first = outline[0]
  const last = outline[outline.length - 1]
  const pts = outline.length > 1 && first && last && first.lat === last.lat && first.lng === last.lng ? outline.slice(0, -1) : outline
  let lat = 0
  let lng = 0
  for (const p of pts) {
    lat += p.lat / pts.length
    lng += p.lng / pts.length
  }
  return { lat, lng }
}

/**
 * The bearing the player approaches the green on, which fixes its front and
 * back: from the newest of `starts` (oldest first) that is off the green, to
 * the green's middle. Null when every start is on the green.
 */
export function greenApproach(outline: GeoPoint[], starts: GeoPoint[]): number | null {
  const mid = greenMiddle(outline)
  for (let i = starts.length - 1; i >= 0; i--) {
    const s = starts[i]!
    // pinSheet measures only a point inside the outline.
    if (pinSheet(outline, s, 0, YARDS_TO_METERS) === null) return bearingDegrees(s.lat, s.lng, mid.lat, mid.lng)
  }
  return null
}

/**
 * Up the green, the way the hole map opens: tee to the green's middle (the
 * map aims at the pin, a degree or two off; the middle keeps the green still
 * while the flag is dragged). A chip from the side never spins it. Falls back
 * to greenApproach when the tee is missing, on the green or under 5 yards out.
 */
export function greenHeading(outline: GeoPoint[], tee: GeoPoint | null, starts: GeoPoint[]): number | null {
  const mid = greenMiddle(outline)
  if (tee && haversineYards(tee.lat, tee.lng, mid.lat, mid.lng) >= 5 && pinSheet(outline, tee, 0, YARDS_TO_METERS) === null) {
    return bearingDegrees(tee.lat, tee.lng, mid.lat, mid.lng)
  }
  return greenApproach(outline, starts)
}

/**
 * The ball on the card: where it is when that fits, else on the card's edge
 * toward it (`inset` in), so a ball 100 yards out still shows which side it's on.
 */
export function ballOnCard(
  [bx, by]: [number, number],
  view: { x: number; y: number; w: number; h: number },
  inset: number,
): { x: number; y: number; off: boolean } {
  const cx = view.x + view.w / 2
  const cy = view.y + view.h / 2
  const k = Math.max(Math.abs(bx - cx) / (view.w / 2 - inset), Math.abs(by - cy) / (view.h / 2 - inset))
  return k <= 1 ? { x: bx, y: by, off: false } : { x: cx + (bx - cx) / k, y: cy + (by - cy) / k, off: true }
}

/** A grid image's corners in metres (east, south) from cell (0,0)'s centre: NW, NE, SE, SW. */
export function gridCorners(width: number, height: number): [number, number][] {
  const h = GREEN_CELL_M / 2
  const e = width * GREEN_CELL_M - h
  const s = height * GREEN_CELL_M - h
  return [[-h, -h], [e, -h], [e, s], [-h, s]]
}

/**
 * The grid cut to the outline the player sees (#1502): a cell stays only if it
 * was surveyed and its centre is inside `ring`. Padded grids run past the
 * green, so redrawing the outline redraws the heat map with no new survey.
 */
export function clipGreenGrid(g: GreenGrid, lng0: number, lat0: number, ring: GeoPoint[]): GreenGrid {
  let south = Infinity, north = -Infinity, west = Infinity, east = -Infinity
  for (const p of ring) {
    south = Math.min(south, p.lat); north = Math.max(north, p.lat)
    west = Math.min(west, p.lng); east = Math.max(east, p.lng)
  }
  const mask = new Uint8Array(g.mask.length)
  const heightsMm = new Float64Array(g.heightsMm.length).fill(NaN)
  for (let r = 0; r < g.height; r++)
    for (let c = 0; c < g.width; c++) {
      const j = r * g.width + c
      if (!g.mask[j]) continue
      const p = gridPointGeo(lng0, lat0, c * GREEN_CELL_M, r * GREEN_CELL_M)
      // The box test only skips work; pointInRing decides.
      if (p.lat < south || p.lat > north || p.lng < west || p.lng > east || !pointInRing(p, ring)) continue
      mask[j] = 1
      heightsMm[j] = g.heightsMm[j]!
    }
  return { ...g, mask, heightsMm }
}

/** A player's outline (#1504) needs this many points; fewer is rarely a green (the mock's bar). */
export const MIN_OUTLINE_POINTS = 4
/** outlineCoverage a player's outline needs for a heat map: the loader's bar for ours. */
export const MIN_OUTLINE_COVERAGE = 0.97
/** A player's outline bigger than this isn't one green (big doubles run ~4,000 m²); the redraw won't save it. */
export const MAX_OUTLINE_AREA_M2 = 5_000

/**
 * The share of `ring`'s grid points (cell centres, on the grid's lattice, past
 * its edges too) that were surveyed. A player's outline (#1504) may run off the
 * padded grid; under 0.97 it gets no heat map, the loader's bar for ours.
 * 0 without counting when the outline (one that doesn't cross itself) holds
 * too many points for the survey to reach the bar: a ring km across would hang
 * the count.
 */
export function outlineCoverage(g: GreenGrid, lng0: number, lat0: number, ring: GeoPoint[]): number {
  const kx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180)
  // The ring in cell units: column c east, row r south of cell (0,0)'s centre.
  const cr = ring.map((p) => ({ c: ((p.lng - lng0) * kx) / GREEN_CELL_M, r: ((lat0 - p.lat) * M_PER_DEG) / GREEN_CELL_M }))
  if (minLatticePoints(cr) * MIN_OUTLINE_COVERAGE > surveyedCells(g)) return 0
  let c0 = Infinity, c1 = -Infinity, r0 = Infinity, r1 = -Infinity
  for (const { c, r } of cr) {
    c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, r); r1 = Math.max(r1, r)
  }
  // The area bound above trusts a ring that doesn't cross itself; a stored
  // bow-tie has area near 0 and a box km across. A real outline sits on its
  // grid, so a box far past it is refused before the per-cell count.
  // ponytail: 4x the grid's cells; a hair-thin spike far off the grid trips it too.
  if ((c1 - c0 + 1) * (r1 - r0 + 1) > 4 * g.width * g.height) return 0
  let n = 0
  let surveyed = 0
  for (let r = Math.ceil(r0); r <= Math.floor(r1); r++)
    for (let c = Math.ceil(c0); c <= Math.floor(c1); c++) {
      if (!pointInRing(gridPointGeo(lng0, lat0, c * GREEN_CELL_M, r * GREEN_CELL_M), ring)) continue
      n++
      if (r >= 0 && r < g.height && c >= 0 && c < g.width && g.mask[r * g.width + c]) surveyed++
    }
  return n ? surveyed / n : 0
}

function surveyedCells(g: GreenGrid): number {
  let m = 0
  for (let j = 0; j < g.mask.length; j++) if (g.mask[j]) m++
  return m
}

/**
 * Fewest lattice points a ring (in cell units) can hold. A point of the ring
 * whose nearest lattice point is outside lies within √½ of the edge, so
 * area ≤ points + (band of √½ around the edge: ≤ √2·perimeter + π/2).
 */
function minLatticePoints(cr: { c: number; r: number }[]): number {
  let twice = 0
  let perimeter = 0
  for (let i = 0, j = cr.length - 1; i < cr.length; j = i++) {
    const a = cr[i]!, b = cr[j]!
    twice += b.c * a.r - a.c * b.r
    perimeter += Math.hypot(a.c - b.c, a.r - b.r)
  }
  return Math.abs(twice) / 2 - Math.SQRT2 * perimeter - Math.PI / 2
}

/**
 * A stored outline (a closed ring), or null when it won't decode or can't
 * hold an area: a closed triangle is the least, four points.
 */
export function decodeOutline(polyline: string | null | undefined): GeoPoint[] | null {
  if (!polyline) return null
  try {
    const ring = decodePolyline(polyline)
    return ring.length >= 4 ? ring : null
  } catch {
    return null
  }
}

export interface RedrawStatus {
  /** What the editor says next: the apps word it ("Tap" on the phone, "Click" on the web). */
  hint: 'crosses' | 'too_big' | 'closed' | 'close' | 'start'
  crosses: boolean
  tooBig: boolean
  /** Points still needed before Save (0 once there are enough). */
  more: number
  /** The points make an outline worth saving (the apps add their own saving state). */
  canSave: boolean
}

/** The redraw editor (#1504) over `pts`, the player's points in order (first not repeated). */
export function redrawStatus(pts: GeoPoint[], closed: boolean): RedrawStatus {
  const n = pts.length
  const crosses = n >= MIN_OUTLINE_POINTS && outlineCrossesItself(pts)
  const tooBig = n >= 3 && ringAreaM2(pts) > MAX_OUTLINE_AREA_M2
  const more = Math.max(0, MIN_OUTLINE_POINTS - n)
  const hint = crosses ? 'crosses' : tooBig ? 'too_big' : closed ? 'closed' : n >= 3 ? 'close' : 'start'
  return { hint, crosses, tooBig, more, canSave: more === 0 && !crosses && !tooBig }
}

/**
 * Fits `ring` north up into a `size` square, its longer side `fill` of it,
 * centred: the returned map takes a point to (x, y) pixels.
 */
export function fitRing(ring: GeoPoint[], size: number, fill: number): (p: GeoPoint) => readonly [number, number] {
  const kx = Math.cos((ring[0]!.lat * Math.PI) / 180)
  const xs = ring.map((p) => p.lng * kx)
  const ys = ring.map((p) => -p.lat)
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const s = (fill * size) / Math.max(x1 - x0, y1 - y0, 1e-9)
  return (p) => [size / 2 + (p.lng * kx - (x0 + x1) / 2) * s, size / 2 + (-p.lat - (y0 + y1) / 2) * s] as const
}

/**
 * Slides a window [`start`, `start + len`] the least it takes to show
 * [`lo`, `hi`]; when both can't fit, `lo` shows. Returns the new start.
 * The green view uses it to keep the pin-sheet bar labels inside the drawing.
 */
export function slideToShow(start: number, len: number, lo: number, hi: number): number {
  const s = hi > start + len ? hi - len : start
  return lo < s ? lo : s
}

/**
 * The order an idle pass reads greens in: from the hole the player starts on,
 * on round the course. `numberOf` gives each id its hole number; an id without
 * one goes where hole `holeCount` would.
 */
export function greenIdleOrder(ids: string[], numberOf: ReadonlyMap<string, number>, firstHoleNumber: number, holeCount: number): string[] {
  const n = Math.max(1, holeCount)
  const away = (id: string) => ((((numberOf.get(id) ?? n) - firstHoleNumber) % n) + n) % n
  return [...ids].sort((a, b) => away(a) - away(b))
}

/** How deep the green is along the player's line, in whole paces (1 pace = 1 yd): the green view's heading. */
export function greenDepthPaces(ring: GeoPoint[], approachDeg: number): number {
  const f = greenFrame(greenMiddle(ring), approachDeg)
  const ys = ring.map((q) => f.toLocal(q).y)
  return Math.round((Math.max(...ys) - Math.min(...ys)) / YARDS_TO_METERS)
}

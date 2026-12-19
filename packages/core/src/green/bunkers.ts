// Greenside bunkers (#457, owner picks 2026-11-30): OSM golf=bunker rings within
// 15 m of a green's edge. A: sand on the green view's paper; B: bunkers on the
// live map with near–far yards from the ball; C (a setting, off by default):
// paces from the pin to each bunker. Measurements only, never advice.
import type { GeoPoint } from '../shot-dispersion-geo'
import { pointInRing } from '../green-outline'
import { METERS_TO_YARDS } from '../units'

/** A bunker is greenside when any part of it is this close to the green's edge. */
export const GREENSIDE_M = 15
/** C draws a leg only to bunkers this close to the pin. */
export const PIN_BUNKER_MAX_PACES = 30
const PACE_M = 0.9144
const M_PER_DEG = 111_320

type Xy = [number, number]

/** Points in metres about `o` (equirectangular; fine at green size). */
function metresAbout(o: GeoPoint) {
  const kx = M_PER_DEG * Math.cos((o.lat * Math.PI) / 180)
  return {
    to: (p: GeoPoint): Xy => [(p.lng - o.lng) * kx, (p.lat - o.lat) * M_PER_DEG],
    from: ([x, y]: Xy): GeoPoint => ({ lat: o.lat + y / M_PER_DEG, lng: o.lng + x / kx }),
  }
}

/** The nearest point on a closed ring to `p` (both in metres). */
function nearestOnRing(p: Xy, ring: Xy[]): Xy {
  let best: Xy = ring[0]!
  let bd = Infinity
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]!
    const b = ring[i]!
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)))
    const q: Xy = [a[0] + t * dx, a[1] + t * dy]
    const d = Math.hypot(q[0] - p[0], q[1] - p[1])
    if (d < bd) {
      bd = d
      best = q
    }
  }
  return best
}

/** The gap between two rings' edges in metres (0 when they touch or one holds the other's vertex). */
export function ringGapM(a: GeoPoint[], b: GeoPoint[]): number {
  if (a.some((p) => pointInRing(p, b)) || b.some((p) => pointInRing(p, a))) return 0
  const m = metresAbout(a[0]!)
  const ra = a.map(m.to)
  const rb = b.map(m.to)
  let best = Infinity
  for (const p of ra) {
    const q = nearestOnRing(p, rb)
    best = Math.min(best, Math.hypot(q[0] - p[0], q[1] - p[1]))
  }
  for (const p of rb) {
    const q = nearestOnRing(p, ra)
    best = Math.min(best, Math.hypot(q[0] - p[0], q[1] - p[1]))
  }
  return best
}

/** The bunkers within GREENSIDE_M of the green's edge. */
export function greensideBunkers(green: GeoPoint[], bunkers: GeoPoint[][]): GeoPoint[][] {
  return bunkers.filter((b) => b.length >= 3 && ringGapM(green, b) <= GREENSIDE_M)
}

/** Chaikin corner cutting, twice: OSM bunkers are 8–15 point polygons and sand edges are soft. */
export function softRing(ring: GeoPoint[]): GeoPoint[] {
  let r = ring
  for (let k = 0; k < 2; k++) {
    const out: GeoPoint[] = []
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!
      const b = r[(i + 1) % r.length]!
      for (const t of [0.25, 0.75]) out.push({ lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t })
    }
    r = out
  }
  return r
}

/**
 * Rings whose edges come this close are one bunker. One bunker split into OSM
 * ways that share nodes, or mapped twice, sits at 0; the stored precision-6
 * points move ≤ 0.08 m. Satellite checks (2026-12-18) of pairs 0.47–0.83 m
 * apart found real separate bunkers with grass between, so the bar stays low.
 */
export const BUNKER_TOUCH_M = 0.2
/** Raster cell for the merged outline (finest; coarser for sand over 100 m across, so a grid stays ≤ 500 cells a side). */
const UNION_CELL_M = 0.2
/** A raster loop smaller than this is a sliver of a spiky OSM way, not sand. */
const MIN_LOOP_M2 = 1

/** Bunkers as every drawing shows them: touching or overlapping rings merged into one, then softened. */
export function drawnBunkers(rings: GeoPoint[][]): GeoPoint[][] {
  return mergeTouchingBunkers(rings).map(softRing)
}

/** Touching or overlapping rings merged into one outline (A touches B touches C → one); the rest unchanged. */
export function mergeTouchingBunkers(rings: GeoPoint[][]): GeoPoint[][] {
  return touchGroups(rings).flatMap((g) => {
    const distinct = [...new Map(g.map((i) => [JSON.stringify(rings[i]), rings[i]!])).values()]
    if (distinct.length === 1) return distinct
    const union = unionOutline(distinct)
    // Rings that only nearly touch rasterise apart: keep them as they are.
    return union.length === 1 ? union : distinct
  })
}

/** Ring indices grouped by touching, transitively (union-find). */
function touchGroups(rings: GeoPoint[][]): number[][] {
  const up = rings.map((_, i) => i)
  const root = (i: number): number => (up[i] === i ? i : (up[i] = root(up[i]!)))
  for (let i = 0; i < rings.length; i++) {
    for (let j = i + 1; j < rings.length; j++) {
      if (root(i) !== root(j) && ringGapM(rings[i]!, rings[j]!) <= BUNKER_TOUCH_M) up[root(j)] = root(i)
    }
  }
  const groups = new Map<number, number[]>()
  rings.forEach((_, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), i]))
  return [...groups.values()]
}

/**
 * The outer outline(s) of the rings' union: fill a fine grid row by row (a cell
 * is sand when its centre is inside any ring), walk the sand's edge, then drop
 * the grid's stair steps. Follows every ring's own edge to within a cell;
 * never a hull. Holes are dropped: bunkers are drawn solid.
 */
function unionOutline(rings: GeoPoint[][]): GeoPoint[][] {
  const m = metresAbout(rings[0]![0]!)
  const xy = rings.map((r) => r.map(m.to))
  const all = xy.flat()
  const [xs, ys] = [all.map((p) => p[0]), all.map((p) => p[1])]
  const cell = Math.max(UNION_CELL_M, (Math.max(...xs) - Math.min(...xs)) / 500, (Math.max(...ys) - Math.min(...ys)) / 500)
  const x0 = Math.min(...xs) - cell
  const y0 = Math.min(...ys) - cell
  const w = Math.ceil((Math.max(...xs) - x0) / cell) + 2
  const h = Math.ceil((Math.max(...ys) - y0) / cell) + 2
  const sand = fillRows(xy, x0, y0, cell, w, h)
  const at = (i: number, j: number) => i >= 0 && j >= 0 && i < w && j < h && sand[j * w + i] === 1
  return sandEdgeLoops(at, w, h)
    .filter((loop) => ringArea(loop) * cell * cell >= MIN_LOOP_M2)
    .map((loop) => simplifyRing(loop, 1))
    .map((loop) => loop.map(([i, j]) => m.from([x0 + i * cell, y0 + j * cell])))
}

/** Even-odd scanline fill of each ring, OR-ed together: 1 where a cell's centre is inside any ring. */
function fillRows(rings: Xy[][], x0: number, y0: number, cell: number, w: number, h: number): Uint8Array {
  const sand = new Uint8Array(w * h)
  for (let j = 0; j < h; j++) {
    const y = y0 + (j + 0.5) * cell
    for (const ring of rings) {
      const xs: number[] = []
      for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
        const [xa, ya] = ring[a]!
        const [xb, yb] = ring[b]!
        if (ya > y !== yb > y) xs.push(xa + ((y - ya) * (xb - xa)) / (yb - ya))
      }
      xs.sort((p, q) => p - q)
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const from = Math.max(0, Math.ceil((xs[k]! - x0) / cell - 0.5))
        const to = Math.min(w - 1, Math.floor((xs[k + 1]! - x0) / cell - 0.5))
        for (let i = from; i <= to; i++) sand[j * w + i] = 1
      }
    }
  }
  return sand
}

/** The sand's edge as closed loops of grid corners (cell units), sand on the left; outer loops only (anticlockwise). */
function sandEdgeLoops(at: (i: number, j: number) => boolean, w: number, h: number): Xy[][] {
  const next = new Map<string, Xy[]>()
  const add = (a: Xy, b: Xy) => next.set(`${a[0]},${a[1]}`, [...(next.get(`${a[0]},${a[1]}`) ?? []), b])
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (!at(i, j)) continue
      if (!at(i, j - 1)) add([i, j], [i + 1, j])
      if (!at(i + 1, j)) add([i + 1, j], [i + 1, j + 1])
      if (!at(i, j + 1)) add([i + 1, j + 1], [i, j + 1])
      if (!at(i - 1, j)) add([i, j + 1], [i, j])
    }
  }
  const loops: Xy[][] = []
  for (const [start, ends] of next) {
    while (ends.length > 0) {
      const loop: Xy[] = [start.split(',').map(Number) as Xy]
      let to = ends.pop()!
      while (`${to[0]},${to[1]}` !== start) {
        loop.push(to)
        to = next.get(`${to[0]},${to[1]}`)!.pop()!
      }
      if (ringArea(loop) > 0) loops.push(loop)
    }
  }
  return loops
}

function ringArea(r: Xy[]): number {
  let s = 0
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += r[j]![0] * r[i]![1] - r[i]![0] * r[j]![1]
  return s / 2
}

/** Douglas–Peucker on a closed ring (tolerance in the ring's units: here one cell, the stair-step height). */
function simplifyRing(ring: Xy[], tol: number): Xy[] {
  const far = ring.reduce((best, p, i) => (Math.hypot(p[0] - ring[0]![0], p[1] - ring[0]![1]) > Math.hypot(ring[best]![0] - ring[0]![0], ring[best]![1] - ring[0]![1]) ? i : best), 0)
  return [...simplifyLine(ring.slice(0, far + 1), tol).slice(0, -1), ...simplifyLine([...ring.slice(far), ring[0]!], tol).slice(0, -1)]
}

function simplifyLine(pts: Xy[], tol: number): Xy[] {
  if (pts.length < 3) return pts
  const [a, b] = [pts[0]!, pts[pts.length - 1]!]
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  let worst = 0
  let at = 0
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((b[0] - a[0]) * (a[1] - pts[i]![1]) - (a[0] - pts[i]![0]) * (b[1] - a[1])) / len
    if (d > worst) [worst, at] = [d, i]
  }
  if (worst <= tol) return [a, b]
  return [...simplifyLine(pts.slice(0, at + 1), tol).slice(0, -1), ...simplifyLine(pts.slice(at), tol)]
}

function insideXy([x, y]: Xy, ring: Xy[]): boolean {
  let c = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!
    const [xj, yj] = ring[j]!
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c
  }
  return c
}

// Fixed jitter so the stipple reads hand-made but never shimmers between frames.
const hash = (a: number, b: number) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453
  return s - Math.floor(s)
}
const r3 = (n: number) => Math.round(n * 1000) / 1000

/** An SVG path of small dots filling a ring given in drawing units (gap = dot spacing, r = dot radius). */
export function sandStipple(ring: Xy[], gap: number, r: number): string {
  const xs = ring.map((q) => q[0])
  const ys = ring.map((q) => q[1])
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  let d = ''
  for (let i = 0, y = y0; y <= y1; y += gap * 0.87, i++) {
    for (let j = 0, x = x0 + (i % 2 ? gap / 2 : 0); x <= x1; x += gap, j++) {
      const p: Xy = [x + (hash(i, j) - 0.5) * gap * 0.6, y + (hash(j, i) - 0.5) * gap * 0.6]
      if (!insideXy(p, ring)) continue
      const rr = r * (0.7 + hash(i + 3, j) * 0.6)
      d += `M${r3(p[0] - rr)} ${r3(p[1])}a${r3(rr)} ${r3(rr)} 0 1 0 ${r3(2 * rr)} 0a${r3(rr)} ${r3(rr)} 0 1 0 ${r3(-2 * rr)} 0`
    }
  }
  return d
}

/** The nearest and farthest edge of a bunker from the ball, whole yards or metres. */
export function bunkerSpan(ball: GeoPoint, bunker: GeoPoint[], unit: 'yards' | 'meters'): { near: number; far: number } {
  const m = metresAbout(ball)
  const ring = bunker.map(m.to)
  const near = Math.hypot(...nearestOnRing([0, 0], ring))
  const far = Math.max(...ring.map((p) => Math.hypot(p[0], p[1])))
  const k = unit === 'meters' ? 1 : METERS_TO_YARDS
  return { near: Math.round(near * k), far: Math.round(far * k) }
}

export type TagSide = 'right' | 'left' | 'long' | 'short'

/**
 * Where a bunker's yardage tag sits, seen down the player's line (ball to the
 * green's middle): beside the bunker for one left or right of the green, past
 * it for one long, before it for one short. `at` is the bunker point on that side.
 */
export function bunkerTagSpot(ball: GeoPoint, greenMiddle: GeoPoint, bunker: GeoPoint[]): { at: GeoPoint; side: TagSide } {
  const m = metresAbout(greenMiddle)
  const b = m.to(ball)
  const len = Math.hypot(b[0], b[1]) || 1
  const up: Xy = [-b[0] / len, -b[1] / len]
  // [across (right +), along (long +)] relative to the green's middle.
  const rel = (q: GeoPoint): Xy => {
    const v = m.to(q)
    return [v[0] * up[1] - v[1] * up[0], v[0] * up[0] + v[1] * up[1]]
  }
  const pts = bunker.map((q) => ({ q, r: rel(q) }))
  const c = pts.reduce<Xy>((s, p) => [s[0] + p.r[0] / pts.length, s[1] + p.r[1] / pts.length], [0, 0])
  const side: TagSide = Math.abs(c[0]) > Math.abs(c[1]) * 0.5 ? (c[0] > 0 ? 'right' : 'left') : c[1] > 0 ? 'long' : 'short'
  const score = (r: Xy) => (side === 'right' ? r[0] : side === 'left' ? -r[0] : side === 'long' ? r[1] : -r[1])
  return { at: pts.reduce((best, p) => (score(p.r) > score(best.r) ? p : best)).q, side }
}

/** C: from the pin to the nearest edge of each bunker within PIN_BUNKER_MAX_PACES, in paces (1 pace = 1 yd). */
export function pinToBunkers(pin: GeoPoint, bunkers: GeoPoint[][]): { to: GeoPoint; paces: number }[] {
  const m = metresAbout(pin)
  return bunkers
    .map((b) => {
      const q = nearestOnRing([0, 0], b.map(m.to))
      return { to: m.from(q), paces: Math.round(Math.hypot(q[0], q[1]) / PACE_M) }
    })
    .filter((l) => l.paces <= PIN_BUNKER_MAX_PACES)
}

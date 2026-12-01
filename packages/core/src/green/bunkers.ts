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

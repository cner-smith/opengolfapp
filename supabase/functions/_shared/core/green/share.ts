// Sharing players' green outlines (#1505, owner picks 2026-11-30). Two drawings
// never match exactly, so they match within a tolerance: overlap (IoU) ≥ 0.85 or a
// mean edge gap ≤ 1 m (research defaults: careful tracing lands ~0.5 m apart and a
// finger on a phone is coarser; retune on real drawings). A fix becomes everyone's
// outline when another player's drawing matches it, or alone when it passes the
// solo checks (sane size and tilt, the pin inside). Run server-side on every
// player's drawings (supabase/functions/share-green-outlines).
import type { GeoPoint } from '../shot-dispersion-geo.ts'
import { outlineCrossesItself, pointInRing, ringAreaM2 } from '../green-outline.ts'
// From slope, not layers: layers → shape → words → share would close a require cycle.
import { HIDE_TILT_PCT } from './slope.ts'

export const MATCH_IOU = 0.85
export const MATCH_GAP_M = 1
/** A green one player drew alone is shared only inside this size (#1375's sane range). */
export const SOLO_MIN_M2 = 150
export const SOLO_MAX_M2 = 1_500
/** No green is longer than this; a longer drawing is junk and never matched (keeps the raster small). */
export const MAX_EXTENT_M = 100

const M_PER_DEG = (Math.PI / 180) * 6_371_000
const IOU_CELL_M = 0.2
const GAP_STEP_M = 0.25

type Xy = [number, number]

/** Both rings in metres about a shared origin (equirectangular; fine at green size). */
function toMetres(a: GeoPoint[], b: GeoPoint[]): [Xy[], Xy[]] {
  const lat0 = a[0]!.lat
  const lng0 = a[0]!.lng
  const kx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180)
  const f = (p: GeoPoint): Xy => [(p.lng - lng0) * kx, (p.lat - lat0) * M_PER_DEG]
  return [a.map(f), b.map(f)]
}

function inside(x: number, y: number, r: Xy[]): boolean {
  let hit = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i]!
    const [xj, yj] = r[j]!
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

/** Overlap over union, counted on a 0.2 m raster. */
export function outlineIoU(a: GeoPoint[], b: GeoPoint[]): number {
  const [ra, rb] = toMetres(a, b)
  const all = [...ra, ...rb]
  const x0 = Math.min(...all.map((p) => p[0]))
  const x1 = Math.max(...all.map((p) => p[0]))
  const y0 = Math.min(...all.map((p) => p[1]))
  const y1 = Math.max(...all.map((p) => p[1]))
  // Rings that can't overlap 0.85 when the union is this wide; skip the raster.
  if (x1 - x0 > 2 * MAX_EXTENT_M || y1 - y0 > 2 * MAX_EXTENT_M) return 0
  let both = 0
  let either = 0
  // ponytail: plain raster, ~60k cells for a large green; fine for a cron over few drawings.
  for (let y = y0 + IOU_CELL_M / 2; y < y1; y += IOU_CELL_M)
    for (let x = x0 + IOU_CELL_M / 2; x < x1; x += IOU_CELL_M) {
      const ia = inside(x, y, ra)
      const ib = inside(x, y, rb)
      if (ia && ib) both++
      if (ia || ib) either++
    }
  return either ? both / either : 0
}

function segDist([px, py]: Xy, [ax, ay]: Xy, [bx, by]: Xy): number {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** Mean distance from points along `from`'s edge (every 0.25 m) to `to`'s edge. */
function oneWayGap(from: Xy[], to: Xy[]): number {
  let sum = 0
  let n = 0
  for (let i = 0; i < from.length; i++) {
    const a = from[i]!
    const b = from[(i + 1) % from.length]!
    const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / GAP_STEP_M))
    for (let s = 0; s < steps; s++) {
      const p: Xy = [a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps]
      let best = Infinity
      for (let j = 0; j < to.length; j++) best = Math.min(best, segDist(p, to[j]!, to[(j + 1) % to.length]!))
      sum += best
      n++
    }
  }
  return sum / n
}

/** The mean gap between two outlines' edges in metres, both ways. */
export function meanEdgeGapM(a: GeoPoint[], b: GeoPoint[]): number {
  const [ra, rb] = toMetres(a, b)
  return (oneWayGap(ra, rb) + oneWayGap(rb, ra)) / 2
}

export function outlinesMatch(a: GeoPoint[], b: GeoPoint[]): boolean {
  return outlineIoU(a, b) >= MATCH_IOU || meanEdgeGapM(a, b) <= MATCH_GAP_M
}

/** Every drawing, matched or alone, must be one area of green size and no longer than a green. */
export function saneOutline(ring: GeoPoint[]): boolean {
  if (ring.length < 3 || outlineCrossesItself(ring)) return false
  const [m] = toMetres(ring, ring)
  const span = (k: 0 | 1) => Math.max(...m.map((p) => p[k])) - Math.min(...m.map((p) => p[k]))
  if (span(0) > MAX_EXTENT_M || span(1) > MAX_EXTENT_M) return false
  const area = ringAreaM2(ring)
  return area >= SOLO_MIN_M2 && area <= SOLO_MAX_M2
}

/** A lone drawing is shared only if it's a sane green with the pin inside, not too steep. */
export function soloOutlineOk(ring: GeoPoint[], pin: GeoPoint | null, tiltPct: number | null): boolean {
  if (!pin || !saneOutline(ring) || !pointInRing(pin, ring)) return false
  return tiltPct == null || tiltPct <= HIDE_TILT_PCT
}

export interface PlayerDrawing {
  ring: GeoPoint[]
  /** When it was drawn (ms); the newest wins a tie. */
  at: number
}

/**
 * One green's shared outline from every player's drawing of it (one per player):
 * the drawing the most others match, with its player count; else the newest lone
 * drawing that passes the solo checks; else nothing. The shared outline is that
 * drawing itself, not an average (a ring average needs point matching; the
 * best-matched drawing sits in the middle of the group anyway).
 */
export function sharedGreenOutline(
  all: PlayerDrawing[],
  soloOk: (ring: GeoPoint[]) => boolean,
  /** When the hole has a pin, every drawing must hold it, matched or alone (two accounts can't publish an off-green outline). */
  pin: GeoPoint | null = null,
): { ring: GeoPoint[]; players: number } | null {
  const drawings = all.filter((d) => saneOutline(d.ring) && (!pin || pointInRing(pin, d.ring)))
  const matches = drawings.map((d, i) => drawings.filter((e, j) => j !== i && outlinesMatch(d.ring, e.ring)).length)
  let best = -1
  drawings.forEach((d, i) => {
    if (matches[i]! > 0 && (best < 0 || matches[i]! > matches[best]! || (matches[i] === matches[best] && d.at > drawings[best]!.at))) best = i
  })
  if (best >= 0) return { ring: drawings[best]!.ring, players: matches[best]! + 1 }
  const solo = drawings.filter((d) => soloOk(d.ring)).sort((x, y) => y.at - x.at)[0]
  return solo ? { ring: solo.ring, players: 1 } : null
}

/** The green view's outline credit for a shared outline, same on both apps. */
export function playersOutline(players: number): string {
  return players === 1 ? 'Player outline' : `Player outline · ${players} players`
}

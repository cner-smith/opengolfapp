// Words and approach-relative measures for a green (#1378). Measurements
// only, never advice.
import { median } from '../shot-patterns.ts'
import type { DistanceUnit } from '../types.ts'
import { FEET_TO_CM, FEET_TO_METERS } from '../units.ts'
import { lidarCredit } from '../green-outline.ts'
import { checkGreenGrid, GREEN_CELL_M, type GreenGrid } from './codec.ts'
import { playersOutline } from './share.ts'
import type { SlopeField } from './slope.ts'

export type SteepnessTerm = 'Flat' | 'Gentle' | 'Moderate' | 'Steep' | 'Severe'

/** Flat < 1 · Gentle 1–2 · Moderate 2–3 · Steep 3–4 · Severe ≥ 4 (%). */
export function steepnessTerm(slopePct: number): SteepnessTerm {
  // A fitted 2% comes out as 1.9999999…; it should still read Moderate.
  const pct = slopePct + 1e-9
  if (pct < 1) return 'Flat'
  if (pct < 2) return 'Gentle'
  if (pct < 3) return 'Moderate'
  if (pct < 4) return 'Steep'
  return 'Severe'
}

/**
 * The slope key on a green's heat map: one band per steepness word, on the same
 * 1 % edges as steepnessTerm, with each band's place (0..1) on a ramp that is
 * full at `fullPct` so an app colours it from its own ramp. The open top band
 * takes the full colour.
 */
export function slopeKey(fullPct: number): { label: string; term: SteepnessTerm; t: number }[] {
  const bands: [string, SteepnessTerm, number | null][] = [
    ['0–1', 'Flat', 0.5],
    ['1–2', 'Gentle', 1.5],
    ['2–3', 'Moderate', 2.5],
    ['3–4', 'Steep', 3.5],
    ['4+', 'Severe', null],
  ]
  return bands.map(([label, term, mid]) => ({ label, term, t: mid == null ? 1 : Math.min(1, mid / fullPct) }))
}

// Ends of the green as the player sees them, by bearing relative to the
// approach: 0 = straight on (the back), 180 = toward the player (the front).
const ENDS = ['back', 'back right', 'right', 'front right', 'front', 'front left', 'left', 'back left']

export function endAt(relDeg: number): string {
  return ENDS[Math.floor((((relDeg % 360) + 360 + 22.5) % 360) / 45)]!
}

/**
 * "Back to front", "Back left to front right": the high end, then the low end,
 * relative to the player's approach bearing. "Level" wherever the steepness
 * reads Flat (under 1%); the hachures keep the lower 0.8% noise floor.
 */
export function bothEndsWords(downhillDeg: number, tiltPct: number, approachDeg: number): string {
  if (steepnessTerm(tiltPct) === 'Flat') return 'Level'
  const rel = downhillDeg - approachDeg
  const s = `${endAt(rel + 180)} to ${endAt(rel)}`
  return s[0]!.toUpperCase() + s.slice(1)
}

export interface FalseFront {
  /** Whole metres in from the front edge. */
  depthM: number
  /** Median fall back toward the player, 1–4 m in from the front edge. */
  pct: number
}

/** A height on the green (a tier step, a crown's fall): whole inches or whole centimetres. */
export function greenHeightWords(cm: number, unit: DistanceUnit): string {
  return unit === 'meters' ? `${Math.round(cm)} cm` : `${Math.round((cm / FEET_TO_CM) * 12)} in`
}

/** "First 13 ft fall back at 6.7%" (imperial), "First 4 m fall back at 6.7%" (metric). */
export function falseFrontWords(ff: FalseFront, unit: DistanceUnit): string {
  const depth = unit === 'meters' ? `${ff.depthM} m` : `${Math.round(ff.depthM / FEET_TO_METERS)} ft`
  return `First ${depth} fall back at ${ff.pct.toFixed(1)}%`
}
const FALSE_FRONT_PCT = 3.5
const FALSE_FRONT_OVER_REST = 1.5

/**
 * The research rule (v2): the median fall back toward the player 1–4 m in
 * from the front edge (the collar skipped) is ≥ 3.5% and ≥ 1.5 points steeper
 * than the rest of the green (≥ 6 m in, ≥ 3 m from the back). Depth counts the
 * 1 m bands from the edge that stay ≥ max(3%, rest + 1%). Distances run along
 * the approach line; only the middle 60% of the green's width is read.
 */
export function falseFront(g: GreenGrid, field: SlopeField, approachDeg: number): FalseFront | null {
  checkGreenGrid(g)
  const { width: W, height: H, mask } = g
  const n = W * H
  if (field.gradN.length !== n) throw new Error('Slope field does not match the grid')
  const b = (approachDeg * Math.PI) / 180
  const fx = Math.sin(b)
  const fy = Math.cos(b)

  const u = new Float64Array(n)
  const v = new Float64Array(n)
  const edges = new Map<number, { front: number; back: number }>()
  let vMin = Infinity
  let vMax = -Infinity
  for (let j = 0; j < n; j++) {
    if (!mask[j]) continue
    const x = (j % W) * GREEN_CELL_M
    const y = -Math.floor(j / W) * GREEN_CELL_M
    u[j] = x * fx + y * fy
    v[j] = x * fy - y * fx
    vMin = Math.min(vMin, v[j]!)
    vMax = Math.max(vMax, v[j]!)
    const key = Math.round(v[j]! / GREEN_CELL_M)
    const e = edges.get(key)
    if (!e) edges.set(key, { front: u[j]!, back: u[j]! })
    else {
      e.front = Math.min(e.front, u[j]!)
      e.back = Math.max(e.back, u[j]!)
    }
  }

  const margin = 0.2 * (vMax - vMin)
  const front: number[] = []
  const rest: number[] = []
  const bands: number[][] = []
  for (let j = 0; j < n; j++) {
    if (!mask[j] || field.collar[j] || v[j]! < vMin + margin || v[j]! > vMax - margin) continue
    const e = edges.get(Math.round(v[j]! / GREEN_CELL_M))!
    const d = u[j]! - e.front + GREEN_CELL_M / 2
    const toBack = e.back + GREEN_CELL_M / 2 - u[j]!
    const fall = 100 * (field.gradE[j]! * fx + field.gradN[j]! * fy)
    if (!Number.isFinite(fall)) continue
    if (d >= 1 && d < 4) front.push(fall)
    if (d >= 6 && toBack >= 3) rest.push(fall)
    if (d >= 1) (bands[Math.floor(d)] ??= []).push(fall)
  }

  const f = median(front)
  const r = median(rest)
  if (f === null || r === null || f < FALSE_FRONT_PCT || f < r + FALSE_FRONT_OVER_REST) return null
  const floor = Math.max(3, r + 1)
  let k = 1
  while ((median(bands[k] ?? []) ?? -Infinity) >= floor) k++
  return { depthM: k, pct: f }
}

/**
 * The green view's source line, the same on phone and web: who flew the survey
 * (only while a slope map shows), whose outline, bunkers, then the pace.
 */
export function greenSourceLine(
  g: { gridSource: string | null; mine: boolean; players: number | null; outlineSource: string | null; bunkers: boolean },
  unit: DistanceUnit,
): string {
  const outline = g.mine
    ? 'your outline'
    : g.players != null
      ? playersOutline(g.players)
      : g.outlineSource === 'osm'
        ? 'OSM outline'
        : g.outlineSource === 'manual'
          ? 'Outline drawn by hand'
          : 'Traced outline'
  return [lidarCredit(g.gridSource), outline, g.bunkers ? 'OSM bunkers' : null, unit === 'meters' ? '1 pace ≈ 0.9 m' : '1 pace = 1 yd']
    .filter(Boolean)
    .join(' · ')
}

/** The heading and line under it when a green shows no slope map. */
export function outlineOnlyWords(state: 'loading' | 'none' | 'error', note: string | null): [string, string] {
  if (state === 'loading') return ['Loading the slope survey…', 'The outline is ready; slope follows.']
  if (state === 'error') return ['Outline only', 'The slope survey didn’t load. Check your connection and reopen the hole.']
  return ['Outline only', note ?? 'No slope survey covers this green yet.']
}

/** The lines under the slope words: the green's shape, then any false front; with no shape, say whether there's a false front. */
export function greenReadLines(shapeWords: string | null, ff: FalseFront | null, unit: DistanceUnit): string[] {
  const ffLine = ff ? `False front · ${falseFrontWords(ff, unit)}` : null
  return shapeWords ? [shapeWords, ffLine].filter((l): l is string => l != null) : [ffLine ?? 'No false front']
}

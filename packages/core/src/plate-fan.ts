// Number plates on the round map (#1208, #1215): each saved shot is a small
// dot with its number on a plate out to one side on a flat leader. Near the
// green the dots crowd, so each plate takes the side that covers least.
// Screen space (px/dp), y down. Both apps draw the plate at these boxes.

import type { GeoPoint } from './shot-dispersion-geo'
import { haversineYards } from './units'

// A plate goes to a corner of its dot; `2` and `3` put it one and two plate
// heights further out on a longer leader, for when the nearer corners are all
// taken (#1389).
type Corner = 'ur' | 'dr' | 'ul' | 'dl'
export type PlateSide = Corner | `${Corner}${2 | 3}`
export type ScreenPt = [number, number]
type Box = [number, number, number, number]

const CORNERS: Corner[] = ['ur', 'dr', 'ul', 'dl']
const LEVELS = 3
const STEP = 22
const sideParts = (side: PlateSide) => ({
  left: side[1] === 'l',
  down: side[0] === 'd',
  level: side.length > 2 ? Number(side[2]) - 1 : 0,
})

// A plate's box around its dot (left, top, right, bottom), for a plate `w`
// wide. The plate starts 20 out from the dot and grows away from it.
function plateOffset(side: PlateSide, w: number): Box {
  const { left, down, level } = sideParts(side)
  const top = down ? 1 + STEP * level : -21 - STEP * level
  return left ? [-20 - w, top, -20, top + 20] : [20, top, 20 + w, top + 20]
}
const NUMBER_ONLY = 20

// How wide shot n's plate is drawn (#737): 20 for a one-digit number, 9 more
// per extra digit; a club ("1 | Dr") adds a divider, 8 a character and 4 of
// slack, so a wide pair like "GW" clears the border (#1389).
// Both apps draw the plate at exactly this width.
export function plateWidth(n: number, club?: string | null): number {
  const digits = String(n).length
  if (!club) return NUMBER_ONLY + 9 * (digits - 1)
  return 23 + 9 * digits + 8 * club.length
}

// Tie-break order: up-right first, then below it, then the left side.
const sidesAt = (level: number): PlateSide[] =>
  CORNERS.map((c) => (level === 0 ? c : (`${c}${level + 1}` as PlateSide)))

// Where both apps draw a plate in the dot's 44 × 44 marker box: the plate's
// top, and its leader as a 1.5-wide bar `height` long at (left, top), turned
// `rotate` degrees. Worked out up-right, from beside the dot (27.6, 20) to
// the plate's near edge, and mirrored for the other corners.
export function plateLayout(side: PlateSide): {
  left: boolean
  plateTop: number
  leader: { left: number; top: number; height: number; rotate: number }
} {
  const { left, down, level } = sideParts(side)
  // The near corners keep their drawn values; further out, the leader runs
  // 15 across and `rise` up to the plate.
  const rise = 5.4 + STEP * level
  const len = Math.hypot(15, rise)
  const [h, a, cy] = level === 0 ? [16, 70, 17.3] : [round(len, 10), round((Math.asin(15 / len) * 180) / Math.PI, 10), 20 - rise / 2]
  const x = left ? 44 - 35.1 : 35.1
  const y = down ? 44 - cy : cy
  return {
    left,
    plateTop: 22 + plateOffset(side, 0)[1],
    leader: { left: round(x - 0.75, 100), top: round(y - h / 2, 100), height: h, rotate: left === down ? a : -a },
  }
}
const round = (v: number, per: number) => Math.round(v * per) / per

// The selected shot's disc is 44 across; keep plates out of its ring.
const SELECTED_RING = 22

export function plateBox(d: ScreenPt, side: PlateSide, w = NUMBER_ONLY): Box {
  const r = plateOffset(side, w)
  return [d[0] + r[0], d[1] + r[1], d[0] + r[2], d[1] + r[3]]
}

const overlaps = (a: Box, b: Box, m: number) =>
  a[0] < b[2] + m && a[2] > b[0] - m && a[1] < b[3] + m && a[3] > b[1] - m
const at = (p: ScreenPt): Box => [p[0], p[1], p[0], p[1]]

// In order, each plate takes the side that covers least: an `obstacle` counts
// worst (the selected shot's callout box: a second pass after placeCallout
// moves plates out from under it, #1389 #1364), then another plate, then the
// selected disc, then any other dot or `others` point (the pin). When all four
// near sides touch a plate or obstacle, the same sides one step further out
// are tried; failing those too, the least-bad slot wins, least overlap first.
// `widths` is each plate's plateWidth; unset = a one-digit number.
export function fanPlates(
  dots: ScreenPt[],
  others: ScreenPt[],
  selected?: ScreenPt,
  widths?: number[],
  obstacles: Box[] = [],
): PlateSide[] {
  const placed: Box[] = []
  const points = [...dots, ...others]
  return dots.map((d, i) => {
    const w = widths?.[i] ?? NUMBER_ONLY
    const score = (s: PlateSide): [number, number] => {
      const b = plateBox(d, s, w)
      const hit = placed.filter((o) => overlaps(o, b, 2))
      return [
        obstacles.filter((o) => overlaps(o, b, 2)).length * 1000 +
          hit.length * 100 +
          (selected && overlaps(b, at(selected), SELECTED_RING) ? 10 : 0) +
          points.filter((o) => o !== d && overlaps(b, at(o), 6)).length,
        hit.reduce((sum, o) => sum + overlapArea(o, b), 0),
      ]
    }
    const best = (sides: PlateSide[]) =>
      sides
        .map((x) => ({ x, s: score(x) }))
        .reduce((b, c) => (c.s[0] < b.s[0] || (c.s[0] === b.s[0] && c.s[1] < b.s[1]) ? c : b))
    // The nearest ring with a free corner; failing all, the least bad.
    const rings = Array.from({ length: LEVELS }, (_, k) => best(sidesAt(k)))
    const pick = rings.find((r) => r.s[0] < 100) ?? best(rings.map((r) => r.x))
    placed.push(plateBox(d, pick.x, w))
    return pick.x
  })
}

const overlapArea = (a: Box, b: Box) =>
  Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))

/** The crumb a map tap meant (#1755): the tap's hitbox can catch two crowded
 *  dots near the green (and a dot's OB ring as well), so take the nearest. */
export function nearestCrumb(tap: GeoPoint, hits: { i: number; at: GeoPoint }[]): number | null {
  let best: { i: number; d: number } | null = null
  for (const h of hits) {
    const d = haversineYards(tap.lat, tap.lng, h.at.lat, h.at.lng)
    if (!best || d < best.d) best = { i: h.i, d }
  }
  return best?.i ?? null
}

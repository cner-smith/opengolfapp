// The wayfinder (#1386): at green zoom, a key at the map's edge pointing at
// the player's ball when it is off screen, with the ball's distance to the pin.
import type { GeoPoint } from '../shot-dispersion-geo'
import type { DistanceUnit } from '../types'
import type { TagSide } from './bunkers'
import { formatDistance, haversineYards, toRadians } from '../units'

/** Out from this the map is not on the green. The web Green key lands at
 *  18.4 on a phone for a 50 m green, 19.6 on a desktop map. */
export const WAYFINDER_MIN_ZOOM = 18
// A ball within this many px of an edge still counts as off screen: about the
// ball marker's radius, so a ball half off the edge gets the arrow.
const MARGIN = 6
// The flag over the cup, px from it: the pole up 38 and the cloth to its right.
const FLAG = { left: -12, top: -38, right: 32, bottom: 8 }

export interface ScreenBox {
  left: number
  top: number
  right: number
  bottom: number
}

export interface WayfinderInput {
  ball: GeoPoint | null
  pin: GeoPoint | null
  zoom: number
  /** A point's screen position, px from the map's top left. */
  project: (p: GeoPoint) => [number, number]
  /** The open map, px: where a ball counts as on screen. Solid chrome along
   *  its edges (a footer) is already taken off; chrome floating over it goes
   *  in `avoid`. */
  area: ScreenBox
  /** px the arrow's ellipse keeps in from the area's edges, so it stays whole. */
  inset: number
  /** Half the arrow's size, px: the box it keeps clear of chrome and the flag. */
  arrow: number
  /** The distance label's box, px, as the renderer draws it on the inner side
   *  (see wayfinderLabelBox). Given, it too keeps clear of chrome and the flag. */
  label?: { width: number; height: number }
  /** The arrow's angle now (its last `theta`), if showing. Slid off chrome, it
   *  stays on this side until the other is clearly nearer, so a turning map
   *  doesn't flip it back and forth round a key in its way. */
  from?: number
  /** Chrome over the map (key columns, drawers, map plates, the map's logo)
   *  that the arrow keeps off but that doesn't hide the ball. */
  avoid?: ScreenBox[]
  unit: DistanceUnit
}

export interface Wayfinder {
  /** The arrow's centre, px, on the ellipse. */
  x: number
  y: number
  /** Toward the ball, degrees clockwise from screen up. */
  rotate: number
  /** Unit vector from the arrow toward the ellipse's centre: the side its
   *  distance label sits on, clear of the screen edge. */
  inward: [number, number]
  /** The arrow's angle on the ellipse, radians from its centre (screen axes,
   *  y down): what a renderer tweens so the arrow travels along the curve. */
  theta: number
  ellipse: WayfinderEllipse
  /** The ball's distance to the pin, in the player's unit. */
  distance: string
  /** Where it rests: the arrow's box, then the label's when one was given. */
  boxes: ScreenBox[]
}

const inside = (x: number, y: number, b: ScreenBox) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom
// How much nearer (radians, 20°) a clear spot on the far side must be to pull
// the arrow round from where it is.
const STAY = Math.PI / 9
const angleGap = (a: number, b: number) => {
  const d = Math.abs(a - b) % (2 * Math.PI)
  return Math.min(d, 2 * Math.PI - d)
}
const overlaps = (a: ScreenBox, b: ScreenBox) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

/** The label's box for an arrow at (x, y): in from it toward the ellipse's
 *  centre, far enough that the two never touch whichever way the arrow sits.
 *  The renderers place it the same way (web RoundMap, app Callouts). */
export function wayfinderLabelBox(x: number, y: number, e: WayfinderEllipse, arrow: number, label: { width: number; height: number }): ScreenBox {
  const d = Math.hypot(e.cx - x, e.cy - y) || 1
  const ix = (e.cx - x) / d
  const iy = (e.cy - y) / d
  const reach = arrow + 2 + (Math.abs(ix) * label.width) / 2 + (Math.abs(iy) * label.height) / 2
  const cx = x + ix * reach
  const cy = y + iy * reach
  return { left: cx - label.width / 2, top: cy - label.height / 2, right: cx + label.width / 2, bottom: cy + label.height / 2 }
}

export function wayfinder(i: WayfinderInput): Wayfinder | null {
  if (!i.ball || !i.pin || i.zoom < WAYFINDER_MIN_ZOOM) return null
  const a = i.area
  const [px, py] = i.project(i.pin)
  if (!inside(px, py, a)) return null
  const [bx, by] = i.project(i.ball)
  if (inside(bx, by, { left: a.left + MARGIN, top: a.top + MARGIN, right: a.right - MARGIN, bottom: a.bottom - MARGIN })) {
    return null
  }

  // A compass rose: the arrow rides an ellipse inscribed in the area, on the
  // ray from its centre toward the ball, slid along the curve off the flag and
  // any chrome.
  const ell = {
    cx: (a.left + a.right) / 2,
    cy: (a.top + a.bottom) / 2,
    rx: (a.right - a.left) / 2 - i.inset,
    ry: (a.bottom - a.top) / 2 - i.inset,
  }
  const r = i.arrow
  const flag = { left: px + FLAG.left, top: py + FLAG.top, right: px + FLAG.right, bottom: py + FLAG.bottom }
  const [x, y] = clearOnEllipse(Math.atan2(by - ell.cy, bx - ell.cx), ell, [flag, ...(i.avoid ?? [])], r, i.label, i.from)

  const deg = (Math.atan2(bx - x, -(by - y)) * 180) / Math.PI
  const toCentre = Math.hypot(ell.cx - x, ell.cy - y) || 1
  const yards = haversineYards(i.pin.lat, i.pin.lng, i.ball.lat, i.ball.lng)
  return {
    x,
    y,
    rotate: (deg + 360) % 360,
    inward: [(ell.cx - x) / toCentre, (ell.cy - y) / toCentre],
    theta: Math.atan2(y - ell.cy, x - ell.cx),
    ellipse: ell,
    distance: formatDistance(yards, i.unit),
    boxes: [
      { left: x - r, top: y - r, right: x + r, bottom: y + r },
      ...(i.label ? [wayfinderLabelBox(x, y, ell, r, i.label)] : []),
    ],
  }
}

export interface WayfinderEllipse {
  cx: number
  cy: number
  rx: number
  ry: number
}

/** The point on the ellipse at angle `t` (radians from its centre, y down). */
export function ellipsePoint(t: number, e: WayfinderEllipse): [number, number] {
  const c = Math.cos(t)
  const s = Math.sin(t)
  const k = 1 / Math.hypot(c / e.rx, s / e.ry)
  return [e.cx + c * k, e.cy + s * k]
}

/** `to`, moved by whole turns to sit within half a turn of `from`: the end of
 *  the shortest tween from `from` (radians with turn 2π, degrees with 360). */
export function nearestTurn(from: number, to: number, turn: number): number {
  return from + ((((to - from) % turn) + turn * 1.5) % turn) - turn / 2
}

// The point on the ellipse at screen angle `at` (radians from the centre), or
// if a block covers it, the nearest point along the curve that none covers.
// The arrow keeps its box off each block (a block grown by `r` holds its
// centre: the curve's crossings of the grown edges); the label keeps its box
// off them too, found by walking the curve. No spot clear for both: the arrow
// alone clear, else where it wants to be. A spot far from `from` counts STAY
// further off.
function clearOnEllipse(
  at: number,
  e: WayfinderEllipse,
  blocks: ScreenBox[],
  r: number,
  label: { width: number; height: number } | undefined,
  from: number | undefined,
): [number, number] {
  const point = (t: number) => ellipsePoint(t, e)
  const grown = blocks.map((b) => ({ left: b.left - r, top: b.top - r, right: b.right + r, bottom: b.bottom + r }))
  const arrowFree = ([x, y]: [number, number]) => !grown.some((b) => x > b.left && x < b.right && y > b.top && y < b.bottom)
  const free = (p: [number, number]) =>
    arrowFree(p) && (!label || !blocks.some((b) => overlaps(wayfinderLabelBox(p[0], p[1], e, r, label), b)))
  const want = point(at)
  if (free(want)) return want
  const crossings = grown.flatMap((b) => [
    ...[b.left, b.right].flatMap((x) => {
      const u = (x - e.cx) / e.rx
      if (Math.abs(u) > 1) return []
      const dy = e.ry * Math.sqrt(1 - u * u)
      return [[x, e.cy - dy], [x, e.cy + dy]] as [number, number][]
    }),
    ...[b.top, b.bottom].flatMap((y) => {
      const v = (y - e.cy) / e.ry
      if (Math.abs(v) > 1) return []
      const dx = e.rx * Math.sqrt(1 - v * v)
      return [[e.cx - dx, y], [e.cx + dx, y]] as [number, number][]
    }),
  ])
  const turn = (p: [number, number]) => {
    const t = Math.atan2(p[1] - e.cy, p[0] - e.cx)
    return angleGap(t, at) + (from != null && angleGap(t, from) > STAY ? STAY : 0)
  }
  const nearest = (ps: [number, number][]) => ps.sort((p, q) => turn(p) - turn(q))[0]
  return nearest([...crossings, ...(label ? walkClear(at, e, free) : [])].filter(free)) ?? nearest(crossings.filter(arrowFree)) ?? want
}

// Each way round the curve from `at` (itself blocked) in 1° steps to the first
// clear point, then halved down to where the blocking ends.
function walkClear(at: number, e: WayfinderEllipse, free: (p: [number, number]) => boolean): [number, number][] {
  const step = Math.PI / 180
  return [1, -1].flatMap((dir) => {
    for (let k = 1; k <= 180; k++) {
      if (!free(ellipsePoint(at + dir * k * step, e))) continue
      let blocked = at + dir * (k - 1) * step
      let clear = at + dir * k * step
      for (let n = 0; n < 24; n++) {
        const mid = (blocked + clear) / 2
        if (free(ellipsePoint(mid, e))) clear = mid
        else blocked = mid
      }
      return [ellipsePoint(clear, e)]
    }
    return []
  })
}

// ---------- bunker tags (#457) on the live map ----------

/** px between a bunker's tag and the bunker point it marks: beside it, and past or before it. */
const TAG_GAP = { side: 4, end: 3 }

/** A bunker tag's box: beside the bunker point for one left or right of the
 *  green, above it (past) for one long, below it (before) for one short. */
export function tagBox([x, y]: [number, number], side: TagSide, size: { width: number; height: number }): ScreenBox {
  const { width: w, height: h } = size
  if (side === 'right') return { left: x + TAG_GAP.side, top: y - h / 2, right: x + TAG_GAP.side + w, bottom: y + h / 2 }
  if (side === 'left') return { left: x - TAG_GAP.side - w, top: y - h / 2, right: x - TAG_GAP.side, bottom: y + h / 2 }
  if (side === 'long') return { left: x - w / 2, top: y - TAG_GAP.end - h, right: x + w / 2, bottom: y - TAG_GAP.end }
  return { left: x - w / 2, top: y + TAG_GAP.end, right: x + w / 2, bottom: y + TAG_GAP.end + h }
}

/** A tag's paper plate, px, "97–109" in the 13 px italic serif: at most 8 a
 *  figure (web draws "440–449" 68 wide, "411–422" 63), 7 the dash, then the
 *  padding, border and hard shadow; 17 px lines + 1 padding + border + shadow. */
export function bunkerTagSize(near: number, far: number): { width: number; height: number } {
  const figures = String(near).length + String(far).length
  return { width: figures * 8 + 7 + 14, height: 22 }
}

/** Where a tag goes: moved by (dx, dy) px to its box. */
export interface TagPlace {
  dx: number
  dy: number
  box: ScreenBox
}

/** Each tag pushed back inside the map if it hangs off an edge; null (hidden,
 *  the outline stays) when it is wholly off the map or would sit on chrome.
 *  A tag on an earlier shown one moves up or down just clear of it, the
 *  shorter way first; hidden when neither move is clear of the map's edges,
 *  chrome and the shown tags. */
export function placeTags(tags: ScreenBox[], chrome: ScreenBox[], area: ScreenBox): (TagPlace | null)[] {
  const into = (lo: number, hi: number, min: number, max: number) => (lo < min ? min - lo : hi > max ? max - hi : 0)
  const down = (b: ScreenBox, dy: number) => ({ ...b, top: b.top + dy, bottom: b.bottom + dy })
  const shown: ScreenBox[] = []
  const clear = (b: ScreenBox) =>
    b.top >= area.top && b.bottom <= area.bottom && !chrome.some((c) => overlaps(b, c)) && !shown.some((s) => overlaps(b, s))
  return tags.map((t) => {
    if (!overlaps(t, area)) return null
    const dx = into(t.left, t.right, area.left, area.right)
    const dy = into(t.top, t.bottom, area.top, area.bottom)
    const box = { left: t.left + dx, top: t.top + dy, right: t.right + dx, bottom: t.bottom + dy }
    if (chrome.some((c) => overlaps(box, c))) return null
    const on = shown.filter((s) => overlaps(box, s))
    const moves = on.length === 0 ? [0] : on.flatMap((s) => [s.top - box.bottom, s.bottom - box.top]).sort((a, b) => Math.abs(a) - Math.abs(b))
    const move = moves.find((m) => clear(down(box, m)))
    if (move == null) return null
    const placed = down(box, move)
    shown.push(placed)
    return { dx, dy: dy + move, box: placed }
  })
}

/** The Height view's low and high plates (#1747), px. The flag is drawn over
 *  them, so it goes in as the first shown tag: a plate on it moves just above
 *  or below it (and off the other plate), or hides when neither is clear. The
 *  room takes in the whole flag so placeTags never moves the flag itself. */
export function placeHeightPlates(plates: (ScreenBox | null)[], flag: ScreenBox | null, area: ScreenBox): (TagPlace | null)[] {
  const lead = flag ? [flag] : []
  const room = flag
    ? { left: Math.min(area.left, flag.left), top: Math.min(area.top, flag.top), right: Math.max(area.right, flag.right), bottom: Math.max(area.bottom, flag.bottom) }
    : area
  const placed = placeTags([...lead, ...plates.filter((p): p is ScreenBox => p != null)], [], room).slice(lead.length)
  let i = 0
  return plates.map((p) => (p ? placed[i++]! : null))
}

/** The wayfinder and the bunker tags together: the tags first, off the chrome;
 *  then the wayfinder, off the chrome and the shown tags; then any tag it still
 *  covers is hidden (the arrow wins). */
export function greenOverlays(i: WayfinderInput, tags: ScreenBox[]): { wayfinder: Wayfinder | null; tags: (TagPlace | null)[] } {
  const chrome = i.avoid ?? []
  const first = placeTags(tags, chrome, i.area)
  const wf = wayfinder({ ...i, avoid: [...chrome, ...first.flatMap((t) => (t ? [t.box] : []))] })
  return { wayfinder: wf, tags: wf ? placeTags(tags, [...chrome, ...wf.boxes], i.area) : first }
}

export interface MapCamera {
  center: GeoPoint
  zoom: number
  /** Compass heading of screen up, degrees. */
  bearing: number
  pitch: number
  /** Where the camera centre renders, px (padding moves it off the middle). */
  centerPx: [number, number]
  /** The map's height, px. */
  height: number
}

// Mapbox's camera, as aim-frame models it: 512 px tiles, and a pinhole eye
// 1.5 map heights back (fov 36.87°). Flat-earth metres near the centre.
const EARTH_CIRCUMFERENCE_M = 40075016.686
const M_PER_DEG = EARTH_CIRCUMFERENCE_M / 360

/** A point's screen position for a camera, px — for maps that can't project off screen. */
export function viewPoint(p: GeoPoint, cam: MapCamera): [number, number] {
  const cos = Math.cos(toRadians(cam.center.lat))
  const k = (512 * 2 ** cam.zoom) / (EARTH_CIRCUMFERENCE_M * cos)
  const east = (p.lng - cam.center.lng) * M_PER_DEG * cos
  const north = (p.lat - cam.center.lat) * M_PER_DEG
  const b = toRadians(cam.bearing)
  const right = (east * Math.cos(b) - north * Math.sin(b)) * k
  const ahead = (east * Math.sin(b) + north * Math.cos(b)) * k
  const tilt = toRadians(cam.pitch)
  const D = 1.5 * cam.height
  // Behind the eye the depth turns negative and the image flips; a tiny
  // depth keeps the point far off on its own side instead.
  const depth = Math.max(D + ahead * Math.sin(tilt), 1e-3 * D)
  return [cam.centerPx[0] + (right * D) / depth, cam.centerPx[1] - (ahead * Math.cos(tilt) * D) / depth]
}

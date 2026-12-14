import { describe, expect, it } from 'vitest'
import type { GeoPoint } from '../shot-dispersion-geo'
import { bunkerTagSize, ellipsePoint, greenOverlays, nearestTurn, placeHeightPlates, placeTags, tagBox, viewPoint, wayfinder, type ScreenBox, type WayfinderInput } from './wayfinder'

const LAT0 = 35.6
const LNG0 = -97.6
const M_PER_DEG = 111_320
const KX = M_PER_DEG * Math.cos((LAT0 * Math.PI) / 180)
const PIN = { lat: LAT0, lng: LNG0 }
// Metres east (x) and north (y) of the pin.
const geo = (x: number, y: number): GeoPoint => ({ lat: LAT0 + y / M_PER_DEG, lng: LNG0 + x / KX })
// A north-up test map: the pin at (200, 300), 4 px to the metre.
const flat = (p: GeoPoint): [number, number] => [
  200 + (p.lng - LNG0) * KX * 4,
  300 - (p.lat - LAT0) * M_PER_DEG * 4,
]
// 150 yd = 137.16 m, 548.64 px on the test map.
const YD150 = 137.16

// A 400 × 600 map with a 20 px inset: the arrow rides the ellipse centred on
// (200, 300) with radii 180 across and 280 down, and keeps a 14 px box clear.
const base = (ball: GeoPoint | null, over: Partial<WayfinderInput> = {}): WayfinderInput => ({
  ball,
  pin: PIN,
  zoom: 19.5,
  project: flat,
  area: { left: 0, top: 0, right: 400, bottom: 600 },
  inset: 20,
  arrow: 14,
  unit: 'yards',
  ...over,
})

describe('wayfinder', () => {
  it('is hidden while the ball is on screen', () => {
    expect(wayfinder(base(geo(25, -25)))).toBeNull()
  })

  it('sits at the bottom of the ellipse, pointing down, for a ball behind the view', () => {
    const w = wayfinder(base(geo(0, -YD150)))!
    expect(w.x).toBeCloseTo(200, 6)
    expect(w.y).toBeCloseTo(580, 6)
    expect(w.rotate).toBeCloseTo(180, 6)
    expect(w.inward[0]).toBeCloseTo(0, 6)
    expect(w.inward[1]).toBeCloseTo(-1, 6)
    expect(w.distance).toBe('150 yd')
    // The angle a renderer tweens along the curve: straight down the screen.
    expect(w.theta).toBeCloseTo(Math.PI / 2, 6)
    expect(w.ellipse).toEqual({ cx: 200, cy: 300, rx: 180, ry: 280 })
  })

  it('sits at the top, right and left of the ellipse', () => {
    const up = wayfinder(base(geo(0, YD150)))!
    expect(up.x).toBeCloseTo(200, 6)
    expect(up.y).toBeCloseTo(20, 6)
    expect(up.rotate).toBeCloseTo(0, 6)
    const right = wayfinder(base(geo(YD150, 0)))!
    expect(right.x).toBeCloseTo(380, 6)
    expect(right.y).toBeCloseTo(300, 6)
    expect(right.rotate).toBeCloseTo(90, 6)
    const left = wayfinder(base(geo(-YD150, 0)))!
    expect(left.x).toBeCloseTo(20, 6)
    expect(left.rotate).toBeCloseTo(270, 6)
  })

  it('rides the curve toward a ball off the corner, in metres for a metric player', () => {
    // (160, -280) m = (640, 1120) px from the centre. On the ellipse:
    // s = 1 / √((640/180)² + (1120/280)²) = 0.186855 → (319.585, 509.275).
    // Haversine: 279.69 m south, 159.82 m east = 322.13 m.
    const w = wayfinder(base(geo(160, -280), { unit: 'meters' }))!
    expect(w.x).toBeCloseTo(319.585, 2)
    expect(w.y).toBeCloseTo(509.275, 2)
    // On the ray from the centre: 180 − atan(640 / 1120)
    expect(w.rotate).toBeCloseTo(150.255, 2)
    expect(w.distance).toBe('322 m')
  })

  it('counts a ball on the very edge as off screen, and one a margin inside as on', () => {
    // y = 600 is 75 m south; y = 580 is 70 m south.
    const w = wayfinder(base(geo(0, -75)))!
    expect(w.y).toBeCloseTo(580, 6)
    expect(wayfinder(base(geo(0, -70)))).toBeNull()
  })

  it('counts a ball 8 px in from the top as in view: only the marker-sized edge band is off', () => {
    // 73 m north = y 8. With a 6 px band that is on screen; a 12 px band
    // called it off and showed the arrow beside a ball in plain view.
    expect(wayfinder(base(geo(0, 73)))).toBeNull()
    // 74 m north = y 4, half under the edge: the arrow shows.
    expect(wayfinder(base(geo(0, 74)))).not.toBeNull()
  })

  it('keeps the arrow off the map logo without hiding a ball beside it', () => {
    // The logo floats over the top left. A ball at y 30 next to it is on
    // screen: no arrow, though the logo box covers that band.
    const logo = { left: 8, top: 8, right: 100, bottom: 32 }
    expect(wayfinder(base(geo(0, 67.5), { avoid: [logo] }))).toBeNull()
  })

  it('is hidden away from green zoom, with no ball, and with the pin off screen', () => {
    expect(wayfinder(base(geo(0, -YD150), { zoom: 17.9 }))).toBeNull()
    expect(wayfinder(base(null))).toBeNull()
    expect(wayfinder(base(geo(0, -YD150), { pin: geo(0, 100) }))).toBeNull()
    expect(wayfinder(base(geo(0, -YD150), { pin: null }))).toBeNull()
  })

  // A live dock: the map runs down to the footer at y 560, with key columns in
  // both bottom corners up to y 440. The columns hide the arrow, not the ball.
  const docked = (ball: GeoPoint) =>
    base(ball, {
      area: { left: 0, top: 0, right: 400, bottom: 560 },
      avoid: [
        { left: 0, top: 440, right: 100, bottom: 560 },
        { left: 300, top: 440, right: 400, bottom: 560 },
      ],
    })

  it('is hidden for a ball in view between the key columns, above the footer', () => {
    // 50 m south = y 500: below the columns' top, above the footer.
    expect(wayfinder(docked(geo(0, -50)))).toBeNull()
  })

  it('sits at the bottom of the ellipse between the key columns, above the footer', () => {
    // 70 m south = y 580, under the footer. The ellipse's bottom is y 540.
    const w = wayfinder(docked(geo(0, -70)))!
    expect(w.x).toBeCloseTo(200, 6)
    expect(w.y).toBeCloseTo(540, 6)
    expect(w.rotate).toBeCloseTo(180, 6)
  })

  it('slides along the ellipse past a key column, to the nearest clear angle', () => {
    // Ball at (-100, 700) px: the ray meets the ellipse at (63.33, 482.22),
    // inside the column grown by the arrow (x < 114, y > 426). The clear
    // stops on the curve: (114, 545.97) at 109.3° and (39.25, 426) at
    // 141.9°; the ray is at 126.9°, so the arrow slides up to (39.25, 426).
    const w = wayfinder(base(geo(-75, -100), { avoid: [{ left: 0, top: 440, right: 100, bottom: 600 }] }))!
    expect(w.x).toBeCloseTo(39.255, 2)
    expect(w.y).toBeCloseTo(426, 6)
    // From (39.25, 426) to (-100, 700)
    expect(w.rotate).toBeCloseTo(206.941, 2)
  })

  it('slides along the ellipse off a flag that stands on it', () => {
    // The pin at (200, 590): its flag grown by the arrow spans x 174–246,
    // y 538–612, over the ellipse's bottom. The ball a touch right of the
    // pin puts the ray at 89.45°; (174, 577.06) is at 95.5° and (246, 570.70)
    // at 80.4°, so the arrow slides left to (174, 577.06).
    const low = (p: GeoPoint): [number, number] => {
      const [x, y] = flat(p)
      return [x, y + 290]
    }
    const w = wayfinder(base(geo(2, -YD150), { project: low }))!
    expect(w.x).toBeCloseTo(174, 6)
    expect(w.y).toBeCloseTo(577.06, 2)
    // From (174, 577.06) to (208, 1138.64): 180 − atan(34 / 561.58)
    expect(w.rotate).toBeCloseTo(176.535, 2)
  })

  // The label: 80 × 26 on the inner side. For a ball behind the view the arrow
  // sits at (200, 580), inward (0, −1): reach 14 + 2 + 26 / 2 = 29, so the
  // label's box is x 160–240, y 538–564.
  const LABEL = { width: 80, height: 26 }
  const overlap = (a: ScreenBox, b: ScreenBox) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

  it('gives the boxes it keeps clear: the arrow and its label', () => {
    const w = wayfinder(base(geo(0, -YD150), { label: LABEL }))!
    const want = [
      [186, 566, 214, 594],
      [160, 538, 240, 564],
    ]
    expect(w.boxes.map((b) => [b.left, b.top, b.right, b.bottom].map((n) => Math.round(n * 1e6) / 1e6))).toEqual(want)
  })

  it('slides along the ellipse until its label is clear of chrome the arrow alone misses', () => {
    // A key over x 150–260, y 400–545: the arrow's grown box stops at y 559,
    // above it at 580, but the label (y 538–564) runs into it. The label lags
    // the arrow round the curve (it sits on the inner side), so it clears the
    // key's left edge 26.5° round to the left, before its right edge clears
    // x 260 some 30° round to the right: the label's right edge meets x 150.
    const key = { left: 150, top: 400, right: 260, bottom: 545 }
    const old = wayfinder(base(geo(0, -YD150), { avoid: [key] }))!
    expect(old.x).toBeCloseTo(200, 6)
    const w = wayfinder(base(geo(0, -YD150), { avoid: [key], label: LABEL }))!
    expect(w.x).toBeLessThan(200)
    expect(w.boxes[1]!.right).toBeCloseTo(150, 2)
    expect(overlap(w.boxes[1]!, key)).toBe(false)
  })

  it('stays on its side of a key in its way while the map turns, until the other side is clearly nearer', () => {
    // A key straight under the centre, x 140–260 (symmetric), y 440–600: the
    // ball straight below wants the ellipse's bottom. Grown by the arrow the
    // key's sides are x 126 and 274, crossing the curve at 106.2° and 73.8°:
    // the same 16.2° each way, so it stays on whichever side it is.
    const key = { left: 140, top: 440, right: 260, bottom: 600 }
    const right = wayfinder(base(geo(0, -YD150), { avoid: [key], from: Math.PI / 2 - 0.5 }))!
    expect(right.x).toBeCloseTo(274, 6)
    expect(wayfinder(base(geo(0, -YD150), { avoid: [key], from: Math.PI / 2 + 0.5 }))!.x).toBeCloseTo(126, 6)
    // The ball swung 10° toward the left (ray at 100°): left 6.2° away but on
    // the far side (+20°), right 26.2°: it stays right.
    const swung = geo(-YD150 * Math.tan(Math.PI / 18), -YD150)
    expect(wayfinder(base(swung, { avoid: [key], from: right.theta }))!.x).toBeCloseTo(274, 6)
    // Without a side it would take the left there.
    expect(wayfinder(base(swung, { avoid: [key] }))!.x).toBeCloseTo(126, 6)
    // 15° (ray at 105°): left 1.2° + 20° beats right 31.2°: it goes round.
    const far = geo(-YD150 * Math.tan(Math.PI / 12), -YD150)
    expect(wayfinder(base(far, { avoid: [key], from: right.theta }))!.x).toBeCloseTo(126, 6)
  })

  it('keeps its label off the flag', () => {
    // The pin at (200, 540): its flag spans x 188–232, y 502–548. The arrow at
    // (200, 580) is clear of it grown (y up to 562), the label (y 538–564)
    // is not. Left, the label's right edge must reach 188 (52 px); right, its
    // left edge 232 (72 px): it goes left.
    const low = (p: GeoPoint): [number, number] => {
      const [x, y] = flat(p)
      return [x, y + 240]
    }
    const flag = { left: 188, top: 502, right: 232, bottom: 548 }
    expect(overlap(wayfinder(base(geo(0, -YD150), { project: low, label: LABEL }))!.boxes[1]!, flag)).toBe(false)
    const w = wayfinder(base(geo(0, -YD150), { project: low, label: LABEL }))!
    expect(w.boxes[1]!.right).toBeCloseTo(188, 2)
  })

  it('on a map turned to the player line, follows the turn', () => {
    // Heading 45: a ball due south of the centre sits down and to the right,
    // 45° off the vertical. On the ellipse: 1 / √(1/180² + 1/280²) = 151.41 px
    // along each axis.
    const cam = { center: PIN, zoom: 19.5, bearing: 45, pitch: 0, centerPx: [200, 300] as [number, number], height: 600 }
    const w = wayfinder(base(geo(0, -YD150), { project: (p) => viewPoint(p, cam) }))!
    expect(w.x).toBeCloseTo(351.41, 2)
    expect(w.y).toBeCloseTo(451.41, 2)
    expect(w.rotate).toBeCloseTo(135, 6)
    expect(w.distance).toBe('150 yd')
  })
})

describe('the tween along the curve', () => {
  it('finds the returned point again from its angle', () => {
    const w = wayfinder(base(geo(160, -280)))!
    const [x, y] = ellipsePoint(w.theta, w.ellipse)
    expect(x).toBeCloseTo(w.x, 6)
    expect(y).toBeCloseTo(w.y, 6)
  })

  it('turns the short way round, across the wrap', () => {
    // 350° to 10° is 20° on, not 340° back; and back again.
    expect(nearestTurn(350, 10, 360)).toBeCloseTo(370, 9)
    expect(nearestTurn(10, 350, 360)).toBeCloseTo(-10, 9)
    // Already wound up: 730° (two turns plus 10°) to 0° goes back 10°.
    expect(nearestTurn(730, 0, 360)).toBeCloseTo(720, 9)
    expect(nearestTurn(3, -3, 2 * Math.PI)).toBeCloseTo(-3 + 2 * Math.PI, 9)
  })
})

describe('viewPoint', () => {
  // Zoom 20 at 35.6°N: 512 · 2^20 / (40 075 016.686 · cos 35.6°) = 16.476 px/m.
  const cam = { center: PIN, zoom: 20, bearing: 0, pitch: 0, centerPx: [200, 300] as [number, number], height: 600 }

  it('puts the camera centre at its screen point and scales by zoom', () => {
    expect(viewPoint(PIN, cam)).toEqual([200, 300])
    const [x, y] = viewPoint(geo(10, 0), cam)
    expect(x).toBeCloseTo(364.76, 1)
    expect(y).toBeCloseTo(300, 6)
  })

  it('turns with the heading: heading 90 puts east at the top', () => {
    const [x, y] = viewPoint(geo(10, 0), { ...cam, bearing: 90 })
    expect(x).toBeCloseTo(200, 6)
    expect(y).toBeCloseTo(135.24, 1)
  })

  it('tilts with the pitch: the eye is 1.5 heights back', () => {
    // 60°: a point s = 100 px ahead lands 100 · cos 60 · 900 / (900 + 100 · sin 60)
    // = 45.61 px above the centre. One 100 px to the side stays 100 px out.
    const tilted = { ...cam, pitch: 60 }
    const ahead = viewPoint(geo(0, 100 / 16.476), tilted)
    expect(ahead[0]).toBeCloseTo(200, 6)
    expect(ahead[1]).toBeCloseTo(254.39, 0)
    expect(viewPoint(geo(100 / 16.476, 0), tilted)[0]).toBeCloseTo(300, 0)
  })

  it('sends a point behind the tilted eye down the screen, not up', () => {
    const [, y] = viewPoint(geo(0, -200), { ...cam, pitch: 60 })
    expect(y).toBeGreaterThan(600)
  })
})

describe('bunker tags on the map', () => {
  const area = { left: 0, top: 0, right: 400, bottom: 600 }

  it('sets a tag beside, past or before its bunker point, a small gap off it', () => {
    const size = { width: 50, height: 22 }
    expect(tagBox([100, 100], 'right', size)).toEqual({ left: 104, top: 89, right: 154, bottom: 111 })
    expect(tagBox([100, 100], 'left', size)).toEqual({ left: 46, top: 89, right: 96, bottom: 111 })
    expect(tagBox([100, 100], 'long', size)).toEqual({ left: 75, top: 75, right: 125, bottom: 97 })
    expect(tagBox([100, 100], 'short', size)).toEqual({ left: 75, top: 103, right: 125, bottom: 125 })
  })

  it('sizes a tag by its figures: 8 a figure, the dash, padding and shadow', () => {
    // "97–109": 5 figures = 40 + 7 + 14.
    expect(bunkerTagSize(97, 109)).toEqual({ width: 61, height: 22 })
    expect(bunkerTagSize(440, 449)).toEqual({ width: 69, height: 22 })
  })

  it('pushes a tag partly off the map back inside, and drops one wholly off it', () => {
    const [a, b, c] = placeTags(
      [
        { left: 380, top: 100, right: 430, bottom: 122 },
        { left: -20, top: -5, right: 30, bottom: 17 },
        { left: 410, top: 100, right: 460, bottom: 122 },
      ],
      [],
      area,
    )
    expect(a).toEqual({ dx: -30, dy: 0, box: { left: 350, top: 100, right: 400, bottom: 122 } })
    expect(b).toEqual({ dx: 20, dy: 5, box: { left: 0, top: 0, right: 50, bottom: 22 } })
    expect(c).toBeNull()
  })

  it('hides a tag on chrome, where it would sit once pushed inside', () => {
    const windDial = { left: 300, top: 40, right: 360, bottom: 95 }
    const [onDial, clear, edge, pushedOn] = placeTags(
      [
        { left: 310, top: 60, right: 350, bottom: 82 },
        { left: 300, top: 100, right: 350, bottom: 122 },
        { left: 250, top: 70, right: 300, bottom: 92 }, // touching the dial's edge is not on it
        { left: 370, top: 60, right: 420, bottom: 82 }, // clear as given; pushed in to x 350–400, on it
      ],
      [windDial],
      area,
    )
    expect(onDial).toBeNull()
    expect(clear).not.toBeNull()
    expect(edge).not.toBeNull()
    expect(pushedOn).toBeNull()
  })

  it('moves a tag that lands on an earlier one up or down, the shorter way, just clear of it', () => {
    // As "249–259" sat over the top of "218–227" on the phone: 14 into it, so up 14 (down would be 30).
    const first = { left: 100, top: 100, right: 170, bottom: 122 }
    const [a, b, c] = placeTags(
      [
        first,
        { left: 150, top: 92, right: 219, bottom: 114 },
        // Overlaps 18 from below: down 18 beats up 26.
        { left: 120, top: 104, right: 180, bottom: 126 },
      ],
      [],
      area,
    )
    expect(a).toEqual({ dx: 0, dy: 0, box: first })
    expect(b).toEqual({ dx: 0, dy: -14, box: { left: 150, top: 78, right: 219, bottom: 100 } })
    // Down 18 lands on nothing else (b now sits above): top 122.
    expect(c).toEqual({ dx: 0, dy: 18, box: { left: 120, top: 122, right: 180, bottom: 144 } })
  })

  it('hides a tag on an earlier one when neither move is clear: off the map or onto chrome', () => {
    const first = { left: 100, top: 0, right: 160, bottom: 22 }
    const key = { left: 0, top: 30, right: 400, bottom: 80 }
    const [a, b] = placeTags([first, { left: 110, top: 6, right: 170, bottom: 28 }], [key], area)
    // Up is off the top; down (y 22–44) is on the key.
    expect(a).not.toBeNull()
    expect(b).toBeNull()
  })

  it('moves the wayfinder off a tag rather than hiding it', () => {
    // The tag sits where the label would (x 160–240, y 538–564).
    const tag = { left: 170, top: 540, right: 230, bottom: 560 }
    const o = greenOverlays(base(geo(0, -YD150), { label: { width: 80, height: 26 } }), [tag])
    expect(o.tags[0]).toEqual({ dx: 0, dy: 0, box: tag })
    expect(o.wayfinder!.x).not.toBeCloseTo(200, 0)
    expect(o.wayfinder!.boxes.some((b) => b.left < tag.right && b.right > tag.left && b.top < tag.bottom && b.bottom > tag.top)).toBe(false)
  })

  it('hides a tag the wayfinder cannot get clear of: the arrow wins', () => {
    const everywhere = { left: 0, top: 0, right: 400, bottom: 600 }
    const o = greenOverlays(base(geo(0, -YD150), { label: { width: 80, height: 26 } }), [everywhere])
    expect(o.wayfinder).not.toBeNull()
    expect(o.tags[0]).toBeNull()
  })

  it('places tags with no wayfinder showing, against the chrome alone', () => {
    const o = greenOverlays(base(geo(25, -25), { avoid: [{ left: 0, top: 0, right: 100, bottom: 40 }] }), [
      { left: 50, top: 20, right: 100, bottom: 42 },
      { left: 150, top: 20, right: 200, bottom: 42 },
    ])
    expect(o.wayfinder).toBeNull()
    expect(o.tags[0]).toBeNull()
    expect(o.tags[1]).not.toBeNull()
  })
})

describe('the Height view low and high plates (#1747)', () => {
  const area = { left: 0, top: 0, right: 300, bottom: 300 }
  // A 30 px flag on a pin at (150, 150): the pole up 26, the cloth to its right.
  const flag = { left: 144, top: 124, right: 168, bottom: 154 }

  it('moves a plate on the flag just clear of it, the shorter way, and leaves the other plate', () => {
    // As on liv-green__height.png: 'high' a few px above the pin, over the cloth.
    const high = { left: 140, top: 136, right: 178, bottom: 151 }
    const low = { left: 60, top: 160, right: 92, bottom: 175 }
    const [l, h] = placeHeightPlates([low, high], flag, area)
    expect(l).toEqual({ dx: 0, dy: 0, box: low })
    // Down 18 to the flag's foot beats up 27 to its top.
    expect(h).toEqual({ dx: 0, dy: 18, box: { left: 140, top: 154, right: 178, bottom: 169 } })
  })

  it('keeps the flag where it is drawn when it hangs off the drawing', () => {
    // The pin near the top: the flag's top 10 px past the edge.
    const high = { left: 140, top: 0, right: 178, bottom: 15 }
    const topFlag = { left: 144, top: -10, right: 168, bottom: 20 }
    const [h] = placeHeightPlates([high], topFlag, area)
    expect(h).toEqual({ dx: 0, dy: 20, box: { left: 140, top: 20, right: 178, bottom: 35 } })
  })

  it('leaves the plates alone with no flag, and keeps a missing plate missing', () => {
    const high = { left: 140, top: 136, right: 178, bottom: 151 }
    expect(placeHeightPlates([null, high], null, area)).toEqual([null, { dx: 0, dy: 0, box: high }])
  })
})

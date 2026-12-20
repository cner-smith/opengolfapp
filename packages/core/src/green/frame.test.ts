import { describe, expect, it } from 'vitest'
import type { GreenGrid } from './codec'
import { encodePolyline } from './polyline'
import { ballOnCard, clipGreenGrid, decodeOutline, fitRing, greenApproach, greenHeading, greenDepthPaces, greenFrame, greenIdleOrder, greenMiddle, gridCorners, gridPointGeo, outlineCoverage, redrawStatus, slideToShow } from './frame'

const LAT0 = 35.6
const LNG0 = -97.6
const M_PER_DEG = 111_320
const KX = M_PER_DEG * Math.cos((LAT0 * Math.PI) / 180)
const O = { lat: LAT0, lng: LNG0 }
// Metres east (x) and north (y) of O.
const geo = (x: number, y: number) => ({ lat: LAT0 + y / M_PER_DEG, lng: LNG0 + x / KX })

describe('greenFrame', () => {
  it('approached from the south: north is forward, east is right', () => {
    const f = greenFrame(O, 0)
    expect(f.toLocal(geo(0, 10)).y).toBeCloseTo(10, 6)
    expect(f.toLocal(geo(0, 10)).x).toBeCloseTo(0, 6)
    expect(f.toLocal(geo(10, 0)).x).toBeCloseTo(10, 6)
    expect(f.toLocal(geo(10, 0)).y).toBeCloseTo(0, 6)
  })

  it('approached from the west (travelling east): east is forward, south is right', () => {
    const f = greenFrame(O, 90)
    expect(f.toLocal(geo(10, 0)).y).toBeCloseTo(10, 6)
    expect(f.toLocal(geo(10, 0)).x).toBeCloseTo(0, 6)
    expect(f.toLocal(geo(0, -10)).x).toBeCloseTo(10, 6)
  })

  it('round-trips a point through local metres', () => {
    const f = greenFrame(O, 37)
    const p = geo(12, -7)
    const l = f.toLocal(p)
    const back = f.toGeo(l.x, l.y)
    expect(back.lat).toBeCloseTo(p.lat, 10)
    expect(back.lng).toBeCloseTo(p.lng, 10)
  })
})

describe('gridPointGeo', () => {
  it('steps east and south from the centre of cell (0,0)', () => {
    const p = gridPointGeo(LNG0, LAT0, 10, 5)
    expect(p.lng).toBeCloseTo(LNG0 + 10 / KX, 10)
    expect(p.lat).toBeCloseTo(LAT0 - 5 / M_PER_DEG, 10)
  })
})

describe('greenMiddle', () => {
  it('averages the ring’s corners, counting a closing point once', () => {
    const m = greenMiddle([geo(0, 0), geo(10, 0), geo(10, 20), geo(0, 20), geo(0, 0)])
    expect(m.lat).toBeCloseTo(geo(5, 10).lat, 10)
    expect(m.lng).toBeCloseTo(geo(5, 10).lng, 10)
  })
})

describe('greenApproach', () => {
  const RING = [geo(0, 0), geo(10, 0), geo(10, 20), geo(0, 20), geo(0, 0)]
  it('bears from the newest start off the green to the green’s middle', () => {
    // The newest start, (5, -40), is due south of the middle (5, 10): travelling north.
    expect(greenApproach(RING, [geo(5, -200), geo(5, -40)])).toBeCloseTo(0, 3)
    // From due west of the middle: travelling east.
    expect(greenApproach(RING, [geo(5, -200), geo(-40, 10)])).toBeCloseTo(90, 3)
  })

  it('skips starts on the green', () => {
    expect(greenApproach(RING, [geo(-40, 10), geo(5, 15)])).toBeCloseTo(90, 3)
  })

  it('is null with no start off the green', () => {
    expect(greenApproach(RING, [geo(5, 15)])).toBeNull()
    expect(greenApproach(RING, [])).toBeNull()
  })
})

describe('greenHeading', () => {
  const RING = [geo(0, 0), geo(10, 0), geo(10, 20), geo(0, 20), geo(0, 0)]
  it('runs tee to green like the hole map, whatever the last chip was', () => {
    // Tee due south; the newest start (a chip) due west would have turned it 90.
    expect(greenHeading(RING, geo(5, -400), [geo(5, -400), geo(-20, 10)])).toBeCloseTo(0, 3)
    expect(greenHeading(RING, geo(-400, 10), [])).toBeCloseTo(90, 2)
  })

  it('falls back to the newest start off the green with no usable tee', () => {
    expect(greenHeading(RING, null, [geo(-40, 10)])).toBeCloseTo(90, 3)
    // A tee on the green (bad data) is no tee.
    expect(greenHeading(RING, geo(5, 15), [geo(-40, 10)])).toBeCloseTo(90, 3)
    expect(greenHeading(RING, null, [])).toBeNull()
  })
})

describe('ballOnCard', () => {
  const VIEW = { x: -50, y: -50, w: 100, h: 100 }
  it('leaves a ball that fits where it is', () => {
    expect(ballOnCard([10, 20], VIEW, 5)).toEqual({ x: 10, y: 20, off: false })
  })

  it('pins a far ball to the edge on its side, toward it', () => {
    // 300 m straight down the screen (back toward the tee): the bottom edge, 5 in.
    expect(ballOnCard([0, 300], VIEW, 5)).toEqual({ x: 0, y: 45, off: true })
    const b = ballOnCard([90, 90], VIEW, 5)
    expect(b.off).toBe(true)
    expect(b.x).toBeCloseTo(45, 6)
    expect(b.y).toBeCloseTo(45, 6)
  })
})

describe('gridCorners', () => {
  it('puts the image edges half a cell outside the cell centres', () => {
    expect(gridCorners(4, 2)).toEqual([[-0.25, -0.25], [1.75, -0.25], [1.75, 0.75], [-0.25, 0.75]])
  })
})

describe('clipGreenGrid', () => {
  // 6×4 cells, all surveyed except (row 0, col 5); heights = cell index.
  const W = 6, H = 4
  const g: GreenGrid = {
    width: W, height: H, stepMm: 2, zMinMm: 0,
    mask: Uint8Array.from({ length: W * H }, (_, j) => (j === 5 ? 0 : 1)),
    heightsMm: Float64Array.from({ length: W * H }, (_, j) => (j === 5 ? NaN : j)),
  }
  // Cell (r, c) centre is c·0.5 m east, r·0.5 m south of O. This box holds columns 1–5 of rows 1–2.
  const box = [geo(0.25, -0.25), geo(2.75, -0.25), geo(2.75, -1.25), geo(0.25, -1.25)]

  it('keeps surveyed cells whose centre is inside the outline, with their heights', () => {
    const out = clipGreenGrid(g, LNG0, LAT0, box)
    const kept = [...out.mask].flatMap((m, j) => (m ? [j] : []))
    expect(kept).toEqual([7, 8, 9, 10, 11, 13, 14, 15, 16, 17])
    expect(kept.map((j) => out.heightsMm[j])).toEqual(kept)
    expect(out.heightsMm[0]).toBeNaN()
    expect([out.width, out.height, out.stepMm, out.zMinMm]).toEqual([W, H, 2, 0])
  })

  it('never turns on an unsurveyed cell and leaves the input alone', () => {
    const all = [geo(-1, 1), geo(5, 1), geo(5, -5), geo(-1, -5)]
    const out = clipGreenGrid(g, LNG0, LAT0, all)
    expect([...out.mask]).toEqual([...g.mask])
    expect(g.mask[5]).toBe(0)
    expect(clipGreenGrid(g, LNG0, LAT0, box).mask).not.toBe(g.mask)
  })

  it('drops every cell when the outline is elsewhere', () => {
    const away = [geo(50, 50), geo(60, 50), geo(60, 40), geo(50, 40)]
    expect(clipGreenGrid(g, LNG0, LAT0, away).mask.some((m) => m)).toBe(false)
  })
})

describe('clipGreenGrid on a slanted edge', () => {
  it('cuts along the outline, not its bounding box', () => {
    const g: GreenGrid = { width: 6, height: 4, stepMm: 2, zMinMm: 0, mask: new Uint8Array(24).fill(1), heightsMm: new Float64Array(24) }
    // Hypotenuse from 2.75 m east, 0.25 m south to 0.25 m east, 1.25 m south.
    const tri = [geo(0.25, -0.25), geo(2.75, -0.25), geo(0.25, -1.25)]
    const out = clipGreenGrid(g, LNG0, LAT0, tri)
    expect([...out.mask].flatMap((m, j) => (m ? [j] : []))).toEqual([7, 8, 9, 10, 13])
  })
})

describe('outlineCoverage', () => {
  // As clipGreenGrid's grid: 6×4 cells, (row 0, col 5) unsurveyed.
  const W = 6, H = 4
  const g: GreenGrid = {
    width: W, height: H, stepMm: 2, zMinMm: 0,
    mask: Uint8Array.from({ length: W * H }, (_, j) => (j === 5 ? 0 : 1)),
    heightsMm: new Float64Array(W * H),
  }
  // Cell (r, c) centre is c·0.5 m east, r·0.5 m south of O.
  const cells = (c0: number, c1: number, r0: number, r1: number) => [
    geo(c0 * 0.5 - 0.25, -(r0 * 0.5 - 0.25)), geo(c1 * 0.5 + 0.25, -(r0 * 0.5 - 0.25)),
    geo(c1 * 0.5 + 0.25, -(r1 * 0.5 + 0.25)), geo(c0 * 0.5 - 0.25, -(r1 * 0.5 + 0.25)),
  ]

  it('is 1 when every cell centre the outline holds was surveyed', () => {
    expect(outlineCoverage(g, LNG0, LAT0, cells(1, 5, 1, 2))).toBe(1)
  })

  it('counts an unsurveyed cell inside the outline as a gap', () => {
    expect(outlineCoverage(g, LNG0, LAT0, cells(1, 5, 0, 1))).toBeCloseTo(9 / 10)
  })

  it('counts the outline past the grid edge as a gap', () => {
    // Columns 4–7 of rows 1–2: columns 6 and 7 are off the grid.
    expect(outlineCoverage(g, LNG0, LAT0, cells(4, 7, 1, 2))).toBeCloseTo(4 / 8)
  })

  it('is 0 for an outline the survey never reaches', () => {
    expect(outlineCoverage(g, LNG0, LAT0, [geo(50, 50), geo(60, 50), geo(60, 40), geo(50, 40)])).toBe(0)
  })
})

describe('outlineCoverage on outlines bigger than the survey', () => {
  const all = (W: number, H: number): GreenGrid => ({ width: W, height: H, stepMm: 2, zMinMm: 0, mask: new Uint8Array(W * H).fill(1), heightsMm: new Float64Array(W * H) })
  // Cells c0..c1 east, r0..r1 south, edges half a cell out (as above).
  const cells = (c0: number, c1: number, r0: number, r1: number) => [
    geo(c0 * 0.5 - 0.25, -(r0 * 0.5 - 0.25)), geo(c1 * 0.5 + 0.25, -(r0 * 0.5 - 0.25)),
    geo(c1 * 0.5 + 0.25, -(r1 * 0.5 + 0.25)), geo(c0 * 0.5 - 0.25, -(r1 * 0.5 + 0.25)),
  ]

  it('answers at once for an outline 2 km across over a 10 m survey', () => {
    // 4,000 × 4,000 lattice points: counting them took seconds and hung the round load.
    const ring = [geo(-1000, 1000), geo(1000, 1000), geo(1000, -1000), geo(-1000, -1000)]
    const t = performance.now()
    expect(outlineCoverage(all(20, 20), LNG0, LAT0, ring)).toBe(0)
    expect(performance.now() - t).toBeLessThan(50)
  })

  it('answers at once for a self-crossing outline 2 km across', () => {
    // A bow-tie: its signed area is 0, so the area bound lets it through.
    const ring = [geo(-1000, 1000), geo(1000, -1000), geo(1000, 1000), geo(-1000, -1000)]
    const t = performance.now()
    expect(outlineCoverage(all(20, 20), LNG0, LAT0, ring)).toBe(0)
    expect(performance.now() - t).toBeLessThan(50)
  })

  it('still counts a big outline the survey fills', () => {
    // 200 × 200 cells (100 m square), the outline on every cell.
    expect(outlineCoverage(all(200, 200), LNG0, LAT0, cells(0, 199, 0, 199))).toBe(1)
  })

  it('still counts an outline just short of the bar', () => {
    // 20 × 20 grid; the outline adds a 21st row off its south edge: 400 of 420.
    expect(outlineCoverage(all(20, 20), LNG0, LAT0, cells(0, 19, 0, 20))).toBeCloseTo(400 / 420)
  })
})

describe('decodeOutline', () => {
  it('keeps a closed triangle (four points)', () => {
    const tri = [geo(0, 0), geo(10, 0), geo(0, 10), geo(0, 0)]
    expect(decodeOutline(encodePolyline(tri))).toHaveLength(4)
  })

  it('refuses a ring with no area, one that will not decode, and none', () => {
    expect(decodeOutline(encodePolyline([geo(0, 0), geo(10, 0), geo(0, 0)]))).toBeNull()
    expect(decodeOutline('\u0001')).toBeNull()
    expect(decodeOutline(undefined)).toBeNull()
    expect(decodeOutline('')).toBeNull()
  })
})

describe('redrawStatus', () => {
  const sq = (m: number) => [geo(0, 0), geo(m, 0), geo(m, m), geo(0, m)]

  it('walks the hints as points go down and the shape closes', () => {
    expect(redrawStatus([], false)).toMatchObject({ hint: 'start', more: 4, canSave: false })
    expect(redrawStatus(sq(20).slice(0, 2), false)).toMatchObject({ hint: 'start', more: 2, canSave: false })
    expect(redrawStatus(sq(20).slice(0, 3), false)).toMatchObject({ hint: 'close', more: 1, canSave: false })
    expect(redrawStatus(sq(20), false)).toMatchObject({ hint: 'close', more: 0, canSave: true })
    expect(redrawStatus(sq(20), true)).toMatchObject({ hint: 'closed', more: 0, canSave: true })
  })

  it('refuses a bow-tie', () => {
    const bow = [geo(0, 0), geo(20, 20), geo(20, 0), geo(0, 20)]
    expect(redrawStatus(bow, true)).toMatchObject({ hint: 'crosses', crosses: true, canSave: false })
  })

  it('refuses an outline over 5,000 m², and takes one just under', () => {
    // 71 m square = 5,041 m²; 70 m = 4,900 m².
    expect(redrawStatus(sq(71), true)).toMatchObject({ hint: 'too_big', tooBig: true, canSave: false })
    expect(redrawStatus(sq(70), true)).toMatchObject({ hint: 'closed', tooBig: false, canSave: true })
    // Three points already make the area: say so before the fourth.
    expect(redrawStatus([geo(0, 0), geo(200, 0), geo(200, 200)], false)).toMatchObject({ hint: 'too_big', canSave: false })
  })
})

describe('fitRing', () => {
  it('fits a 100 m × 50 m outline north up, its long side 85% of the square, centred', () => {
    const ring = [geo(0, 0), geo(100, 0), geo(100, 50), geo(0, 50), geo(0, 0)]
    const at = fitRing(ring, 300, 0.85)
    // 255 px over 100 m: 2.55 px/m. West edge 150 − 50·2.55; north edge 150 − 25·2.55.
    const [x, y] = at(geo(0, 50))
    expect(x).toBeCloseTo(22.5, 3)
    expect(y).toBeCloseTo(86.25, 3)
    const [x2, y2] = at(geo(100, 0))
    expect(x2).toBeCloseTo(277.5, 3)
    expect(y2).toBeCloseTo(213.75, 3)
  })
})

describe('greenIdleOrder', () => {
  it('reads from the starting hole on round the course; an unknown hole goes where the last would', () => {
    const numberOf = new Map([['h1', 1], ['h15', 15], ['h16', 16], ['h17', 17], ['h18', 18]])
    expect(greenIdleOrder(['h1', 'h15', 'h16', 'x', 'h17', 'h18'], numberOf, 16, 18)).toEqual(['h16', 'h17', 'x', 'h18', 'h1', 'h15'])
  })
})

describe('greenDepthPaces', () => {
  // 20 m wide, 32.004 m deep (35 paces) north-south.
  const ring = [geo(0, 0), geo(20, 0), geo(20, 32.004), geo(0, 32.004)]
  it('measures along the player\'s line: 35 paces walking north, 22 walking east (20 m)', () => {
    expect(greenDepthPaces(ring, 0)).toBe(35)
    expect(greenDepthPaces(ring, 90)).toBe(22)
  })
})

describe('slideToShow', () => {
  it('leaves a window that already shows the span', () => {
    expect(slideToShow(0, 100, 10, 90)).toBe(0)
  })
  it('slides back to show a label past the start (the clipped "20", #green-view)', () => {
    expect(slideToShow(0, 100, -8, 80)).toBe(-8)
  })
  it('slides forward to show the far end', () => {
    expect(slideToShow(0, 100, 30, 120)).toBe(20)
  })
  it('shows the start when the span is longer than the window', () => {
    expect(slideToShow(0, 100, -10, 150)).toBe(-10)
  })
})

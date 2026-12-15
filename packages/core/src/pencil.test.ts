import { describe, expect, it } from 'vitest'
import { cardWriteUp, marksFor, marksPath, pencilEllipse, pencilLine, pencilTick } from './pencil'

describe('pencil marks', () => {
  it('draws nothing at par, one gesture for birdie / bogey, two for eagle / double', () => {
    expect(marksFor(0, 3)).toEqual([])
    expect(marksFor(-1, 3)).toHaveLength(1)
    expect(marksFor(1, 3)).toHaveLength(1)
    const eagle = marksFor(-2, 3)
    const double = marksFor(3, 3)
    expect(eagle).toHaveLength(2)
    expect(double).toHaveLength(2)
    // The second gesture starts 50 ms after the first ends.
    expect(eagle[1]!.at).toBe(eagle[0]!.m.dur + 50)
    expect(double[1]!.at).toBe(double[0]!.m.dur + 50)
  })

  it('is seeded: the same hole draws the same mark on web and mobile', () => {
    expect(marksFor(-1, 7)).toEqual(marksFor(-1, 7))
    expect(pencilTick(7)).toEqual(pencilTick(7))
    expect(marksFor(-1, 7)).not.toEqual(marksFor(-1, 8))
    expect(pencilTick(7)).not.toEqual(pencilTick(8))
  })
})

describe('marksPath', () => {
  it('draws the mark over time: nothing before it starts, more as it goes, then the full outline', () => {
    const ms = marksFor(-1, 3)
    const full = marksPath(ms, 1e9)
    expect(marksPath(ms, 0)).toBe('')
    expect(full).toMatch(/^M[\d.-]+ [\d.-]+ Q.*Z$/)
    expect(marksPath(ms, ms[0]!.m.dur / 2).length).toBeLessThan(full.length)
  })
})

describe('pencilEllipse', () => {
  // Half-extents of the drawn line, from its points.
  const extent = (ms: ReturnType<typeof pencilEllipse>) => {
    const pts = ms.flatMap((x) => x.m.strokes.flatMap((st) => st.pts))
    return { x: Math.max(...pts.map((p) => Math.abs(p.x))), y: Math.max(...pts.map((p) => Math.abs(p.y))) }
  }

  it('turns a long ring by its tilt: upright at 90°, lying flat at 0°', () => {
    // a = 40, b = 10. Flat, the line reaches about 40 across and 10 down;
    // turned 90° it is the other way round. The hand wobbles and drifts
    // outward by up to ~15%, so the checks leave that much room.
    const flat = extent(pencilEllipse(40, 10, 400, 3, 0))
    const upright = extent(pencilEllipse(40, 10, 400, 3, 90))
    expect(flat.x).toBeGreaterThan(38)
    expect(flat.y).toBeLessThan(13)
    expect(upright.y).toBeGreaterThan(38)
    expect(upright.x).toBeLessThan(13)
  })

  it('keeps the old slight lean when no tilt is given', () => {
    expect(pencilEllipse(29, 12, 220, 7)).toEqual(pencilEllipse(29, 12, 220, 7, -6))
  })
})

describe('pencilLine', () => {
  it('runs the given length, centred, and is seeded', () => {
    const pts = pencilLine(40, 3)[0]!.m.strokes[0]!.pts
    expect(Math.min(...pts.map((p) => p.x))).toBeCloseTo(-20, 0)
    expect(Math.max(...pts.map((p) => p.x))).toBeCloseTo(20, 0)
    expect(Math.max(...pts.map((p) => Math.abs(p.y)))).toBeLessThan(2)
    expect(pencilLine(40, 3)).toEqual(pencilLine(40, 3))
    expect(pencilLine(40, 3)).not.toEqual(pencilLine(40, 4))
    expect(pencilLine(40, 3, 380)[0]!.m.dur).toBe(380)
  })
})

describe('cardWriteUp', () => {
  it('pencils marked holes in order, step apart, under par last and slower; par takes no slot', () => {
    const plan = cardWriteUp([
      { number: 3, toPar: -1 },
      { number: 1, toPar: 1 },
      { number: 2, toPar: 0 },
      { number: 4, toPar: 2 },
      { number: 5, toPar: -2 },
    ])
    expect([...plan.keys()]).toEqual([1, 4, 3, 5])
    expect(plan.get(1)).toEqual({ delay: 0, pace: 1 })
    expect(plan.get(4)).toEqual({ delay: 45, pace: 1 })
    expect(plan.get(3)).toEqual({ delay: 90, pace: 1.3 })
    expect(plan.get(5)).toEqual({ delay: 135, pace: 1.3 })
    expect(plan.has(2)).toBe(false)
  })
})

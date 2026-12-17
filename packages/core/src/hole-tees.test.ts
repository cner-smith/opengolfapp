import { describe, expect, it } from 'vitest'
import {
  isWholeStrokeIndexCard,
  resolveCourseTee,
  resolveHole,
  scoredHolePars,
  strokeIndexDuplicates,
  type HoleBase,
} from './hole-tees'

const base: HoleBase = {
  par: 4,
  yards: 380,
  stroke_index: 7,
  tee_lat: 55.95,
  tee_lng: -3.19,
}

describe('resolveHole', () => {
  it('falls through to base when no tee override exists (the common case — sparse data)', () => {
    expect(resolveHole(base, null)).toEqual({
      par: 4,
      yards: 380,
      strokeIndex: 7,
      teeLat: 55.95,
      teeLng: -3.19,
    })
  })

  it('applies a tee override for yards/par/stroke_index/tee location', () => {
    const resolved = resolveHole(base, {
      yards: 350,
      par: 5,
      stroke_index: 3,
      tee_lat: 55.951,
      tee_lng: -3.191,
    })
    expect(resolved).toEqual({
      par: 5,
      yards: 350,
      strokeIndex: 3,
      teeLat: 55.951,
      teeLng: -3.191,
    })
  })

  it('a partial tee override only overrides the fields it sets', () => {
    const resolved = resolveHole(base, {
      yards: 350,
      par: null,
      stroke_index: null,
      tee_lat: null,
      tee_lng: null,
    })
    expect(resolved).toEqual({
      par: 4,
      yards: 350,
      strokeIndex: 7,
      teeLat: 55.95,
      teeLng: -3.19,
    })
  })

  it('round override par wins over tee override par', () => {
    const resolved = resolveHole(
      base,
      { yards: 350, par: 5, stroke_index: 3, tee_lat: null, tee_lng: null },
      { par: 6 },
    )
    expect(resolved.par).toBe(6)
  })

  it("the round's stroke index beats the tee's, which beats the base (#1821)", () => {
    const teeRow = { yards: null, par: null, stroke_index: 3, tee_lat: null, tee_lng: null }
    expect(resolveHole(base, teeRow, { stroke_index: 11 }).strokeIndex).toBe(11)
    expect(resolveHole(base, null, { stroke_index: 11 }).strokeIndex).toBe(11)
    expect(resolveHole(base, teeRow, { stroke_index: null }).strokeIndex).toBe(3)
    expect(resolveHole(base, null, { stroke_index: undefined }).strokeIndex).toBe(7)
  })

  it("a round stroke index leaves par precedence alone", () => {
    const teeRow = { yards: null, par: 5, stroke_index: 3, tee_lat: null, tee_lng: null }
    expect(resolveHole(base, teeRow, { stroke_index: 11 }).par).toBe(5)
    expect(resolveHole(base, teeRow, { par: 3, stroke_index: 11 }).par).toBe(3)
  })

  it('live override tee location wins over tee override', () => {
    const resolved = resolveHole(
      base,
      { yards: null, par: null, stroke_index: null, tee_lat: 10, tee_lng: 10 },
      { par: 6 },
      { tee_lat: 30, tee_lng: 30 },
    )
    expect(resolved.teeLat).toBe(30)
    expect(resolved.teeLng).toBe(30)
  })
})

describe('resolveCourseTee', () => {
  const tees = [
    { id: 't1', tee_color: 'white' },
    { id: 't2', tee_color: 'blue' },
  ] as Parameters<typeof resolveCourseTee>[0]

  it('prefers matching by id', () => {
    expect(resolveCourseTee(tees, 't2', 'white')?.id).toBe('t2')
  })

  it('falls back to tee_color when id does not match', () => {
    expect(resolveCourseTee(tees, 'nonexistent', 'blue')?.id).toBe('t2')
  })

  it('falls back to tee_color when id is absent', () => {
    expect(resolveCourseTee(tees, null, 'white')?.id).toBe('t1')
  })

  it('matches tee_color case-insensitively (round.tee_color casing is not guaranteed)', () => {
    expect(resolveCourseTee(tees, null, 'White')?.id).toBe('t1')
    expect(resolveCourseTee(tees, null, 'BLUE')?.id).toBe('t2')
  })

  it('returns null when neither id nor color match', () => {
    expect(resolveCourseTee(tees, null, null)).toBeNull()
    expect(resolveCourseTee(tees, 'nope', 'green')).toBeNull()
  })
})

describe('scoredHolePars', () => {
  // holes.par 4 everywhere; tee t1 plays it as a 5, tee t2 as a 3.
  const rows = [
    { course_tee_id: 't1', par: 5 },
    { course_tee_id: 't2', par: 3 },
  ]
  const scored = (par: number | null, score: number | null = 5) => ({ score, par, holes: { par: 4, hole_tees: rows } })

  it("uses the played tee's par over holes.par", () => {
    expect(scoredHolePars([scored(null)], 't1')).toEqual([5])
    expect(scoredHolePars([scored(null)], 't2')).toEqual([3])
  })

  it('hole_scores.par beats the tee par', () => {
    expect(scoredHolePars([scored(6)], 't1')).toEqual([6])
  })

  it("no tee, or a tee with no row for the hole: holes.par", () => {
    expect(scoredHolePars([scored(null)], null)).toEqual([4])
    expect(scoredHolePars([scored(null)], 't3')).toEqual([4])
    expect(scoredHolePars([{ score: 5, par: null, holes: { par: 4, hole_tees: [{ course_tee_id: 't1', par: null }] } }], 't1')).toEqual([4])
  })

  it('skips holes with no score; a hole row missing reads as par 4', () => {
    expect(scoredHolePars([scored(null, 0), scored(null, null), { score: 3, par: null, holes: null }], 't1')).toEqual([4])
  })
})

describe('strokeIndexDuplicates', () => {
  const card = (...si: (number | null)[]) => si.map((strokeIndex, i) => ({ number: i + 1, strokeIndex }))

  it('a card with no repeats has no warnings', () => {
    expect(strokeIndexDuplicates(card(5, 1, 11, 17)).size).toBe(0)
  })

  it('a pair: each hole names the other', () => {
    expect(strokeIndexDuplicates(card(5, 1, 5, 17))).toEqual(
      new Map([
        [1, [3]],
        [3, [1]],
      ]),
    )
  })

  it('a triple: each hole names the other two', () => {
    expect(strokeIndexDuplicates(card(2, 2, 7, 2))).toEqual(
      new Map([
        [1, [2, 4]],
        [2, [1, 4]],
        [4, [1, 2]],
      ]),
    )
  })

  it('blank holes are never duplicates', () => {
    expect(strokeIndexDuplicates(card(null, null, 3, null)).size).toBe(0)
  })
})

describe('isWholeStrokeIndexCard', () => {
  const permutation = [5, 1, 11, 17, 3, 13, 15, 7, 9, 6, 2, 12, 18, 4, 14, 16, 8, 10]

  it('a full 1-18 card', () => {
    expect(isWholeStrokeIndexCard(permutation, 18)).toBe(true)
  })

  it('a nine with odd indexes', () => {
    expect(isWholeStrokeIndexCard([1, 3, 5, 7, 9, 11, 13, 15, 17], 9)).toBe(true)
  })

  it('a missing hole', () => {
    expect(isWholeStrokeIndexCard([...permutation.slice(0, 17), null], 18)).toBe(false)
    expect(isWholeStrokeIndexCard(permutation.slice(0, 17), 18)).toBe(false)
  })

  it('a duplicate', () => {
    expect(isWholeStrokeIndexCard([...permutation.slice(0, 17), 8], 18)).toBe(false)
  })

  it('a value outside 1-18', () => {
    expect(isWholeStrokeIndexCard([...permutation.slice(0, 17), 19], 18)).toBe(false)
    expect(isWholeStrokeIndexCard([...permutation.slice(0, 17), 0], 18)).toBe(false)
    expect(isWholeStrokeIndexCard([...permutation.slice(0, 17), 2.5], 18)).toBe(false)
  })

  it('no holes', () => {
    expect(isWholeStrokeIndexCard([], 0)).toBe(false)
  })
})

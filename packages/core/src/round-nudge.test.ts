import { describe, it, expect } from 'vitest'
import {
  finishedRecently,
  pickRoundFocus,
  roundBestWorst,
  roundFocusHeadline,
  roundHighlight,
  selectNudgeDrills,
  strokesInWords,
} from './round-nudge'

const base = { sg_off_tee: 0, sg_approach: 0, sg_around_green: 0, sg_putting: 0 }

describe('pickRoundFocus', () => {
  it('returns the most-negative category', () => {
    expect(pickRoundFocus({ ...base, sg_approach: -2.1, sg_putting: -0.6 }))
      .toEqual({ category: 'approach', sgDelta: -2.1 })
  })

  it('returns null when nothing is below the threshold (good/flat round)', () => {
    expect(pickRoundFocus({ ...base, sg_approach: -0.3 })).toBeNull()
    expect(pickRoundFocus({ ...base, sg_putting: 0.4 })).toBeNull()
  })

  it('ignores null categories and returns null when all null', () => {
    expect(
      pickRoundFocus({ sg_off_tee: null, sg_approach: null, sg_around_green: null, sg_putting: null }),
    ).toBeNull()
    expect(pickRoundFocus({ ...base, sg_off_tee: null, sg_approach: -1.5 }))
      .toEqual({ category: 'approach', sgDelta: -1.5 })
  })

  it('breaks exact ties by putting > approach > around_green > off_tee', () => {
    expect(pickRoundFocus({ ...base, sg_off_tee: -1.0, sg_putting: -1.0 }))
      .toEqual({ category: 'putting', sgDelta: -1.0 })
  })

  it('includes the exact -0.5 threshold boundary (gate is > not >=)', () => {
    expect(pickRoundFocus({ ...base, sg_approach: -0.5 }))
      .toEqual({ category: 'approach', sgDelta: -0.5 })
  })
})

describe('roundFocusHeadline', () => {
  it('names the category and the strokes lost, one decimal', () => {
    expect(roundFocusHeadline({ category: 'approach', sgDelta: -2.13 }))
      .toBe('Approach cost you about 2.1 strokes this round.')
  })
  it('handles the around-green label', () => {
    expect(roundFocusHeadline({ category: 'around_green', sgDelta: -1.0 }))
      .toBe('Around the green cost you about 1.0 strokes this round.')
  })
})

const d = (id: string, facility: string[] | null) => ({ id, facility })

describe('selectNudgeDrills', () => {
  it('keeps drills that need no facility or a facility the player has', () => {
    const drills = [d('a', null), d('b', ['range']), d('c', ['net'])]
    expect(selectNudgeDrills(drills, ['range']).map((x) => x.id)).toEqual(['a', 'b'])
  })
  it('caps at the limit (default 2)', () => {
    const drills = [d('a', null), d('b', null), d('c', null)]
    expect(selectNudgeDrills(drills, []).map((x) => x.id)).toEqual(['a', 'b'])
  })
  it('returns empty when nothing matches the player facilities', () => {
    expect(selectNudgeDrills([d('a', ['net'])], ['range'])).toEqual([])
  })
})

const h = (number: number, score: number, par = 4) => ({ number, score, par })

describe('roundBestWorst', () => {
  it('picks the best and worst hole by score to par, the first of equals', () => {
    expect(roundBestWorst([h(1, 5), h(2, 4), h(3, 6), h(4, 3, 3), h(5, 6)])).toEqual({
      best: { number: 2, toPar: 0 },
      worst: { number: 3, toPar: 2 },
    })
  })

  it('reads par as played: a 4 on a par 5 beats a 3 on a par 3', () => {
    expect(roundBestWorst([h(1, 3, 3), h(2, 4, 5)])?.best).toEqual({ number: 2, toPar: -1 })
  })

  it('is null when every hole is the same to par, or none is scored', () => {
    expect(roundBestWorst([h(1, 5), h(2, 6, 5)])).toBeNull()
    expect(roundBestWorst([])).toBeNull()
  })
})

describe('strokesInWords', () => {
  it('spells small counts', () => {
    expect(strokesInWords(1)).toBe('one stroke')
    expect(strokesInWords(2)).toBe('two strokes')
    expect(strokesInWords(12)).toBe('12 strokes')
  })
})

describe('finishedRecently', () => {
  const now = Date.parse('2026-12-14T12:00:00Z')
  it('is true for a round finished in the last ten minutes', () => {
    expect(finishedRecently('2026-12-14T11:52:00Z', now)).toBe(true)
  })
  it('is false for an older finish, none, or a bad date', () => {
    expect(finishedRecently('2026-12-14T11:49:00Z', now)).toBe(false)
    expect(finishedRecently(null, now)).toBe(false)
    expect(finishedRecently('not a date', now)).toBe(false)
  })
})

describe('roundHighlight', () => {
  const card = [h(1, 4), h(2, 3), h(3, 5), h(4, 1, 3), h(5, 3, 5)]
  it('leads with a personal best, then the best here', () => {
    expect(roundHighlight({ personal: 'ever', length: 18, holes: card })).toEqual({ text: 'Your best 18 yet.', best: true })
    expect(roundHighlight({ personal: 'course', length: 9, holes: card })).toEqual({ text: 'Best score here.', best: false })
  })

  it('else names the best holes: an ace before eagles before birdies', () => {
    expect(roundHighlight({ personal: null, length: 18, holes: card })?.text).toBe('An ace on 4.')
    expect(roundHighlight({ personal: null, length: 18, holes: [h(1, 3), h(5, 3, 5)] })?.text).toBe('An eagle on 5.')
    expect(roundHighlight({ personal: null, length: 18, holes: [h(1, 3), h(7, 3), h(9, 3)] })?.text).toBe('Birdies on 1, 7 and 9.')
    expect(roundHighlight({ personal: null, length: 18, holes: [h(2, 3)] })?.text).toBe('A birdie on 2.')
    expect(roundHighlight({ personal: null, length: 18, holes: [h(2, 2, 5)] })?.text).toBe('An albatross on 2.')
  })

  it('is null with nothing under par, and never counts an unscored hole', () => {
    expect(roundHighlight({ personal: null, length: 18, holes: [h(1, 4), h(2, 0)] })).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import {
  stepHandicapText,
  adjustedScore,
  calculateDifferential,
  calculateHandicapIndex,
  formatHandicapIndex,
  formatWholeHandicap,
  expectedStrokesCaption,
  handicapIndexEdited,
  handicapIndexField,
  plusHandicapToggle,
  plusStartNumber,
  plusStartText,
  stepPlusHandicap,
  typedHandicapSign,
  handicapProvenance,
  parseHandicapIndex,
  readHandicapIndexField,
  handicapIndexStorable,
} from './handicap'

describe('calculateDifferential', () => {
  it('matches the WHS formula (84, 71.2, 124) → 11.7', () => {
    // (84 - 71.2) * 113 / 124 = 11.6645... → rounded to 11.7
    expect(calculateDifferential(84, 71.2, 124)).toBe(11.7)
  })

  it('returns negative differentials for sub-rating rounds', () => {
    expect(calculateDifferential(68, 70.5, 130)).toBeLessThan(0)
  })

  it('throws when slope is zero, negative, or non-finite', () => {
    expect(() => calculateDifferential(80, 72, 0)).toThrow()
    expect(() => calculateDifferential(80, 72, -120)).toThrow()
    expect(() => calculateDifferential(80, 72, Number.NaN)).toThrow()
  })

  it('rounds to one decimal place', () => {
    // (90 - 72) * 113 / 113 = 18.000 → 18
    expect(calculateDifferential(90, 72, 113)).toBe(18)
  })
})

describe('calculateHandicapIndex (WHS)', () => {
  it('returns null with fewer than three differentials', () => {
    expect(calculateHandicapIndex([])).toBe(null)
    expect(calculateHandicapIndex([10])).toBe(null)
    expect(calculateHandicapIndex([10, 12])).toBe(null)
  })

  it('uses lowest 1 minus 2.0 at 3 differentials', () => {
    // best 1 of [15, 12, 10] = 10; 10 - 2.0 = 8.0
    expect(calculateHandicapIndex([15, 12, 10])).toBe(8.0)
  })

  it('uses lowest 1 minus 1.0 at 4 differentials', () => {
    // best 1 of [15, 12, 11, 10] = 10; 10 - 1.0 = 9.0
    expect(calculateHandicapIndex([15, 12, 11, 10])).toBe(9.0)
  })

  it('uses lowest 1 with no adjustment at 5 differentials', () => {
    // best 1 of [10, 11, 12, 13, 14] = 10
    expect(calculateHandicapIndex([10, 11, 12, 13, 14])).toBe(10.0)
  })

  it('uses average of lowest 2 minus 1.0 at 6 differentials', () => {
    // best 2 of [10, 11, 12, 13, 14, 15] = (10 + 11) / 2 = 10.5; - 1.0 = 9.5
    expect(calculateHandicapIndex([10, 11, 12, 13, 14, 15])).toBe(9.5)
  })

  it('uses average of lowest 2 with no adjustment at 7 differentials', () => {
    // best 2 = (10 + 11) / 2 = 10.5
    expect(calculateHandicapIndex([10, 11, 12, 13, 14, 15, 16])).toBe(10.5)
  })

  it('uses average of lowest 3 at 9 differentials', () => {
    // best 3 of 9.0..17.0 = (9.0 + 10.0 + 11.0) / 3 = 10.0
    const diffs = [9.0, 10.0, 11.0, 12.0, 13.0, 14.0, 15.0, 16.0, 17.0]
    expect(calculateHandicapIndex(diffs)).toBe(10.0)
  })

  it('uses average of lowest 4 at 12 differentials', () => {
    // best 4 = (8 + 9 + 10 + 11) / 4 = 9.5
    const diffs = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]
    expect(calculateHandicapIndex(diffs)).toBe(9.5)
  })

  it('uses average of lowest 8 of all 20 at 20 differentials', () => {
    const diffs = [
      8.0, 8.5, 9.1, 9.5, 10.0, 10.4, 10.8, 11.2, 11.5, 11.9,
      12.3, 12.7, 13.0, 13.4, 13.7, 14.0, 14.4, 14.8, 15.2, 15.5,
    ]
    // best 8 = (8.0 + 8.5 + 9.1 + 9.5 + 10.0 + 10.4 + 10.8 + 11.2) / 8
    //       = 77.5 / 8 = 9.6875 → 9.7
    expect(calculateHandicapIndex(diffs)).toBe(9.7)
  })

  it('uses only the most recent 20 at 25 differentials', () => {
    // First (most recent) 20 are 5..24; next 5 are 25..29 (all higher).
    // The recent-20 window's best 8 = (5+6+7+8+9+10+11+12)/8 = 8.5.
    // Without the window cap the best 8 would still be 5..12 = 8.5,
    // so to actually exercise the cap we put low values in the OLDEST
    // slots and high values in the newest 20. Reorder so the newest 20
    // are 30..49 and the oldest 5 are 1..5 — those should be ignored.
    const newest20 = Array.from({ length: 20 }, (_, i) => 30 + i) // 30..49 (most recent)
    const oldest5 = [1, 2, 3, 4, 5] // older — should be excluded
    const diffs = [...newest20, ...oldest5]
    // best 8 of recent 20 = (30+31+32+33+34+35+36+37)/8 = 33.5
    expect(calculateHandicapIndex(diffs)).toBe(33.5)
  })

  it('rounds to one decimal place', () => {
    // [10, 10, 10] → best 1 = 10; - 2.0 = 8.0
    expect(calculateHandicapIndex([10.0, 10.0, 10.0])).toBe(8.0)
  })

  it('caps the index at 54.0', () => {
    // best 1 of [60, 70, 80] = 60; - 2.0 = 58 → capped to 54.0
    expect(calculateHandicapIndex([60, 70, 80])).toBe(54.0)
  })

  it('ignores non-finite differentials', () => {
    const idx = calculateHandicapIndex([
      8,
      9,
      10,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ])
    // After filter: [8, 9, 10] — 3 valid diffs → best 1 = 8; - 2.0 = 6.0
    expect(idx).toBe(6.0)
  })

  it('does not apply the legacy 0.96 multiplier anywhere', () => {
    // Spot check: 5 diffs, lowest = 12. WHS yields 12.0, not 11.5.
    expect(calculateHandicapIndex([12, 13, 14, 15, 16])).toBe(12.0)
  })
})

describe('adjustedScore (net double bogey)', () => {
  // Rating = par keeps the Course Handicap at index × slope / 113.
  const tee = (courseRating: number, slopeRating = 113) => ({ courseRating, slopeRating })
  const eighteen = (strokeIndex?: boolean) =>
    Array.from({ length: 18 }, (_, i) => ({
      score: 10,
      par: 4,
      strokeIndex: strokeIndex ? i + 1 : null,
    }))

  it('caps a scratch player at par + 2', () => {
    expect(adjustedScore(eighteen(), 0, tee(72))).toBe(18 * 6)
  })

  it('the #670 example: 15-index, par 3, receiving 1 stroke → 6, not 7', () => {
    const holes = eighteen(true).map((h, i) => (i === 0 ? { ...h, par: 3, score: 7 } : { ...h, score: 4 }))
    // CH 15 on par 71 / rating 71 → stroke index 1 (hole 1) receives a stroke.
    expect(adjustedScore(holes, 15, tee(71))).toBe(6 + 17 * 4)
  })

  it('allocates strokes by stroke index', () => {
    // CH 20: every hole gets 1, stroke index 1–2 get a second.
    const total = adjustedScore(eighteen(true), 20, tee(72))
    expect(total).toBe(2 * 8 + 16 * 7)
  })

  it('without a stroke index, gives each hole the average share', () => {
    // CH 20 → 20 / 18 per hole: the caps add up to par + 36 + 20.
    expect(adjustedScore(eighteen(), 20, tee(72))).toBeCloseTo(72 + 36 + 20, 9)
  })

  it('without a stroke index, a 15-handicap is not held to par + 2 (#670 review)', () => {
    const holes = eighteen().map((h, i) => (i === 0 ? { ...h, par: 3, score: 7 } : { ...h, score: 4 }))
    // CH 15 on par 71 / rating 71 → 15/18 of a stroke on hole 1: cap 5.83, not 5.
    expect(adjustedScore(holes, 15, tee(71))).toBeCloseTo(5 + 15 / 18 + 17 * 4, 9)
  })

  it('uses slope and rating for the Course Handicap', () => {
    // 10 × 130/113 + (74 − 72) = 13.5 → 14: stroke index 1–14 get 1.
    expect(adjustedScore(eighteen(true), 10, tee(74, 130))).toBe(14 * 7 + 4 * 6)
  })

  it('a plus handicap gives strokes back on the highest stroke index', () => {
    // CH −2: stroke index 17 and 18 cap at par + 1.
    expect(adjustedScore(eighteen(true), -2, tee(72))).toBe(16 * 6 + 2 * 5)
  })

  it('a 9-hole round uses half the index', () => {
    const nine = eighteen(true).slice(0, 9)
    // 18 / 2 = 9 on par 36 / rating 36 → 1 stroke per hole.
    expect(adjustedScore(nine, 18, tee(36))).toBe(9 * 7)
  })

  it('a nine with odd stroke indexes allocates as 1-9 would', () => {
    // CH 4 on a nine: the four lowest indexes get a stroke, whatever their values.
    const nine = (si: number[]) => si.map((strokeIndex, i) => ({ score: i < 4 ? 10 : 4, par: 4, strokeIndex }))
    const odd = adjustedScore(nine([1, 3, 5, 7, 9, 11, 13, 15, 17]), 8, tee(36))
    expect(odd).toBe(adjustedScore(nine([1, 2, 3, 4, 5, 6, 7, 8, 9]), 8, tee(36)))
    expect(odd).toBe(4 * 7 + 5 * 4)
  })

  it('one blank stroke index: every hole gets the average share', () => {
    // As the #670 review case above, but only hole 18 is blank: hole 1 (SI 1)
    // still caps at 5 + 15/18, not the allocated 6.
    const holes = eighteen(true).map((h, i) =>
      i === 0 ? { ...h, par: 3, score: 7 } : i === 17 ? { ...h, score: 4, strokeIndex: null } : { ...h, score: 4 },
    )
    expect(adjustedScore(holes, 15, tee(71))).toBeCloseTo(5 + 15 / 18 + 17 * 4, 9)
  })

  it('does not raise scores below the cap', () => {
    expect(adjustedScore([{ score: 3, par: 4 }], 8, tee(4))).toBe(3)
  })
})

describe('handicapProvenance', () => {
  it('0 differentials → provisional (entered-only, e.g. mobile)', () => {
    expect(handicapProvenance(0)).toBe('provisional')
  })

  it('1-2 differentials → provisional (below WHS minimum, index not yet derived)', () => {
    expect(handicapProvenance(1)).toBe('provisional')
    expect(handicapProvenance(2)).toBe('provisional')
  })

  it('exactly 3 differentials → calculated (WHS minimum)', () => {
    expect(handicapProvenance(3)).toBe('calculated')
  })

  it('many differentials → calculated', () => {
    expect(handicapProvenance(20)).toBe('calculated')
  })

  it('threshold matches calculateHandicapIndex returning non-null', () => {
    // The provenance threshold and the calc minimum must agree: a count
    // that yields a real index must be labelled calculated, and vice versa.
    const twoDiffs = [10.1, 12.4]
    const threeDiffs = [10.1, 12.4, 9.8]
    expect(calculateHandicapIndex(twoDiffs)).toBeNull()
    expect(handicapProvenance(twoDiffs.length)).toBe('provisional')
    expect(calculateHandicapIndex(threeDiffs)).not.toBeNull()
    expect(handicapProvenance(threeDiffs.length)).toBe('calculated')
  })
})

describe('formatHandicapIndex', () => {
  it('prints one decimal, and a plus handicap (stored negative) with a plus', () => {
    expect(formatHandicapIndex(12.4)).toBe('12.4')
    expect(formatHandicapIndex(15)).toBe('15.0')
    expect(formatHandicapIndex(0)).toBe('0.0')
    expect(formatHandicapIndex(-2)).toBe('+2.0')
    expect(formatHandicapIndex(-0.04)).toBe('0.0')
  })
})

describe('parseHandicapIndex', () => {
  it('reads what a golfer types: a plus handicap is stored negative', () => {
    expect(parseHandicapIndex('12.4')).toBe(12.4)
    expect(parseHandicapIndex(' 12,4 ')).toBe(12.4)
    expect(parseHandicapIndex('+2')).toBe(-2)
    expect(parseHandicapIndex('+2.3')).toBe(-2.3)
    // '-1.5' is read as the stored form of a plus 1.5, so it shows as +1.5.
    expect(parseHandicapIndex('-1.5')).toBe(-1.5)
    expect(parseHandicapIndex('8.25')).toBe(8.3)
  })

  it('rejects text that is not a number', () => {
    expect(parseHandicapIndex('')).toBeNull()
    expect(parseHandicapIndex('abc')).toBeNull()
    expect(parseHandicapIndex('1.2.3')).toBeNull()
    expect(parseHandicapIndex('+')).toBeNull()
  })
})

describe('formatWholeHandicap', () => {
  it('rounds to the stroke and gives a plus handicap its plus', () => {
    expect(formatWholeHandicap(12.4)).toBe('12')
    expect(formatWholeHandicap(14.5)).toBe('15')
    expect(formatWholeHandicap(-2)).toBe('+2')
    expect(formatWholeHandicap(-2.4)).toBe('+2')
    // Math.round(-0.4) is -0: still scratch, no sign.
    expect(formatWholeHandicap(-0.4)).toBe('0')
  })
})

describe('expectedStrokesCaption', () => {
  // The old caption was "strokes to hole out" for every player (#1804).
  it('names the handicap the expected strokes are for', () => {
    expect(expectedStrokesCaption(14.2, 5)).toEqual({
      caption: 'for a 14.2\nto hole out',
      label: '5.0 strokes for a 14.2 handicap to hole out',
    })
  })
  it('says the default is a typical 15 when no index is set', () => {
    expect(expectedStrokesCaption(null, 4.2)).toEqual({
      caption: 'for a typical 15\nto hole out',
      label: '4.2 strokes for a typical 15 handicap to hole out',
    })
  })
  it('calls zero scratch and gives a plus handicap its plus', () => {
    expect(expectedStrokesCaption(0, 3.8).caption).toBe('for scratch\nto hole out')
    expect(expectedStrokesCaption(-0.04, 3.8).label).toBe('3.8 strokes for a scratch golfer to hole out')
    expect(expectedStrokesCaption(-2, 3.7).caption).toBe('for a +2.0\nto hole out')
  })
  it('says "an" before 8, 11 and 18', () => {
    expect(expectedStrokesCaption(8, 4).caption).toBe('for an 8.0\nto hole out')
    expect(expectedStrokesCaption(11.4, 4).caption).toBe('for an 11.4\nto hole out')
    expect(expectedStrokesCaption(18, 4).caption).toBe('for an 18.0\nto hole out')
    expect(expectedStrokesCaption(-8, 4).caption).toBe('for a +8.0\nto hole out')
  })
  it('says the number is not known yet without one', () => {
    expect(expectedStrokesCaption(14, null).label).toBe('Expected strokes not known yet')
  })
})

describe('handicapIndexField', () => {
  it('pre-fills the number alone, with the toggle on for a plus handicap', () => {
    expect(handicapIndexField(null)).toEqual({ text: '', plus: false })
    expect(handicapIndexField(undefined)).toEqual({ text: '', plus: false })
    expect(handicapIndexField(-2)).toEqual({ text: '2.0', plus: true })
    expect(handicapIndexField(13)).toEqual({ text: '13.0', plus: false })
    // -0.04 rounds to scratch: no plus.
    expect(handicapIndexField(-0.04)).toEqual({ text: '0.0', plus: false })
  })
})

// #1883: a WHS recompute past the 0012 check failed the profile update and
// was only warned about, so the stale index stayed.
describe('handicapIndexStorable', () => {
  it('is the 0012 range: a plus 10 to 54', () => {
    expect(handicapIndexStorable(-10)).toBe(true)
    expect(handicapIndexStorable(54)).toBe(true)
    expect(handicapIndexStorable(12.4)).toBe(true)
    expect(handicapIndexStorable(-19.3)).toBe(false)
    expect(handicapIndexStorable(-10.1)).toBe(false)
    expect(handicapIndexStorable(54.1)).toBe(false)
  })
})

describe('readHandicapIndexField', () => {
  // The stored range is the 0012 check: -10 (a plus 10) to 54.
  const read = (text: string, plus = false) => readHandicapIndexField({ text, plus })

  it('reads the number, signed by the toggle; blank clears', () => {
    expect(read('')).toEqual({ index: null })
    expect(read('   ', true)).toEqual({ index: null })
    expect(read('15')).toEqual({ index: 15 })
    expect(read('2', true)).toEqual({ index: -2 })
    // Number('12,4') is NaN: the old forms rejected it.
    expect(read('12,4')).toEqual({ index: 12.4 })
    expect(read('10', true)).toEqual({ index: -10 })
    expect(read('54')).toEqual({ index: 54 })
    expect(read('0', true)).toEqual({ index: 0 })
  })

  it('still reads a sign left in the text as plus', () => {
    // Number('+2') is 2: the old forms saved a plus 2 as a 2.
    expect(read('+2')).toEqual({ index: -2 })
    expect(read('-2')).toEqual({ index: -2 })
    expect(read('+2', true)).toEqual({ index: -2 })
  })

  it('says why it cannot save', () => {
    expect(read('abc')).toEqual({ error: 'Handicap must be a number' })
    expect(read('54.1')).toEqual({ error: 'Handicap must be between +10 and 54' })
    expect(read('10.1', true)).toEqual({ error: 'Handicap must be between +10 and 54' })
    // A plus toggle on a 12 is a plus 12: past the plus end.
    expect(read('12', true)).toEqual({ error: 'Handicap must be between +10 and 54' })
  })

  it('round-trips a stored index through the pre-fill', () => {
    for (const index of [-10, -2, 0, 12.4, 54]) {
      expect(readHandicapIndexField(handicapIndexField(index))).toEqual({ index })
    }
  })
})

describe('handicapIndexEdited', () => {
  it('is an edit only when the field would save a different index', () => {
    expect(handicapIndexEdited({ text: '13', plus: false }, 13)).toBe(false)
    expect(handicapIndexEdited({ text: '13.0', plus: false }, 13)).toBe(false)
    expect(handicapIndexEdited({ text: '2', plus: true }, -2)).toBe(false)
    expect(handicapIndexEdited({ text: '', plus: false }, null)).toBe(false)
    expect(handicapIndexEdited({ text: '', plus: true }, undefined)).toBe(false)
    // The toggle alone flips the sign: that is an edit.
    expect(handicapIndexEdited({ text: '2', plus: false }, -2)).toBe(true)
    expect(handicapIndexEdited({ text: '', plus: false }, 13)).toBe(true)
    expect(handicapIndexEdited({ text: '13', plus: false }, null)).toBe(true)
    // Text that can't save still counts, so Save stays on and shows the error.
    expect(handicapIndexEdited({ text: 'abc', plus: false }, 13)).toBe(true)
  })
})

describe('typedHandicapSign', () => {
  it('takes a typed sign off the number and asks for the plus toggle', () => {
    expect(typedHandicapSign('+2')).toEqual({ text: '2', plus: true })
    expect(typedHandicapSign(' -1.5')).toEqual({ text: '1.5', plus: true })
    expect(typedHandicapSign('+')).toEqual({ text: '', plus: true })
    expect(typedHandicapSign('12,4')).toEqual({ text: '12,4', plus: false })
    expect(typedHandicapSign('')).toEqual({ text: '', plus: false })
  })
})

describe('stepPlusHandicap', () => {
  it('asks the first time it turns on for a golfer who is not plus', () => {
    const start = plusHandicapToggle(12.4)
    expect(start).toEqual({ plus: false, asking: false, confirmed: false })
    const asking = stepPlusHandicap(start, 'on')
    expect(asking).toEqual({ plus: false, asking: true, confirmed: false })
    expect(stepPlusHandicap(asking, 'cancel')).toEqual(start)
    const on = stepPlusHandicap(asking, 'confirm')
    expect(on).toEqual({ plus: true, asking: false, confirmed: true })
    // Once confirmed, off and on again does not ask a second time.
    const off = stepPlusHandicap(on, 'off')
    expect(off).toEqual({ plus: false, asking: false, confirmed: true })
    expect(stepPlusHandicap(off, 'on')).toEqual(on)
  })

  it('does not ask a golfer whose stored index is already plus', () => {
    const start = plusHandicapToggle(-2)
    expect(start).toEqual({ plus: true, asking: false, confirmed: true })
    const off = stepPlusHandicap(start, 'off')
    expect(stepPlusHandicap(off, 'on')).toEqual(start)
    // A new golfer (no index) is asked.
    expect(stepPlusHandicap(plusHandicapToggle(null), 'on').asking).toBe(true)
  })

  it('leaves the toggle alone when it is already on', () => {
    const on = plusHandicapToggle(-2)
    expect(stepPlusHandicap(on, 'on')).toBe(on)
  })
})

describe('plusStartNumber / plusStartText', () => {
  it('keeps a number a plus can have, and lands past the plus end on a plus 1', () => {
    expect(plusStartNumber(28)).toBe(1)
    expect(plusStartNumber(10.1)).toBe(1)
    expect(plusStartNumber(10)).toBe(10)
    expect(plusStartNumber(3)).toBe(3)
    expect(plusStartNumber(0)).toBe(0)
    expect(plusStartText('15')).toBe('1.0')
    expect(plusStartText('12,4')).toBe('1.0')
    expect(plusStartText('3')).toBe('3')
    expect(plusStartText('')).toBe('')
    expect(plusStartText('abc')).toBe('abc')
  })
})

describe('stepHandicapText', () => {
  it('steps a whole stroke either way', () => {
    expect(stepHandicapText({ text: '18', plus: false }, 1)).toBe('19.0')
    expect(stepHandicapText({ text: '12.4', plus: false }, -1)).toBe('11.4')
  })

  it('stays in the stored range for the sign', () => {
    expect(stepHandicapText({ text: '54', plus: false }, 1)).toBe('54.0')
    expect(stepHandicapText({ text: '0.5', plus: false }, -1)).toBe('0.0')
    expect(stepHandicapText({ text: '10', plus: true }, 1)).toBe('10.0')
  })

  it('steps from 0 when the text is not a number', () => {
    expect(stepHandicapText({ text: '', plus: false }, 1)).toBe('1.0')
    expect(stepHandicapText({ text: 'abc', plus: false }, -1)).toBe('0.0')
  })
})

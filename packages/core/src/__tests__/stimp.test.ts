import { describe, expect, it } from 'vitest'
import { formatStimp, greensMeta, stepStimp } from '../stimp'

describe('stepStimp: the green speed stepper', () => {
  it('starts at 10 from Not sure, whichever key', () => {
    expect(stepStimp(null, 1)).toBe(10)
    expect(stepStimp(null, -1)).toBe(10)
  })

  it('moves half a foot a press', () => {
    expect(stepStimp(10, 1)).toBe(10.5)
    expect(stepStimp(10.5, -1)).toBe(10)
  })

  it('stays within 7 to 14', () => {
    expect(stepStimp(14, 1)).toBe(14)
    expect(stepStimp(7, -1)).toBe(7)
    // An imported reading outside the stepper's range comes back into it.
    expect(stepStimp(15.5, -1)).toBe(14)
    expect(stepStimp(5, 1)).toBe(7)
  })
})

describe('greensMeta: "Greens: 11" with the round', () => {
  it('whole and half feet', () => {
    expect(greensMeta(11)).toBe('Greens: 11')
    expect(greensMeta(10.5)).toBe('Greens: 10.5')
    expect(formatStimp(9)).toBe('9')
  })

  it('nothing when not entered', () => {
    expect(greensMeta(null)).toBeNull()
    expect(greensMeta(undefined)).toBeNull()
  })
})

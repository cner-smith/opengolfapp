import { describe, expect, it } from 'vitest'
import { formatStimp, parseStimp, stimpFor, stimpMeta } from '../stimp'

describe('parseStimp: a typed stimp', () => {
  it('reads feet, to a tenth', () => {
    expect(parseStimp('11')).toEqual({ ok: true, value: 11 })
    expect(parseStimp(' 10.5 ')).toEqual({ ok: true, value: 10.5 })
    expect(parseStimp('10,5')).toEqual({ ok: true, value: 10.5 })
    expect(parseStimp('9.87')).toEqual({ ok: true, value: 9.9 })
  })

  it('takes 5 to 16, inclusive', () => {
    expect(parseStimp('5')).toEqual({ ok: true, value: 5 })
    expect(parseStimp('16')).toEqual({ ok: true, value: 16 })
    expect(parseStimp('4.9')).toEqual({ ok: false })
    expect(parseStimp('16.1')).toEqual({ ok: false })
  })

  it('empty is none; anything else is refused', () => {
    expect(parseStimp('')).toEqual({ ok: true, value: null })
    expect(parseStimp('  ')).toEqual({ ok: true, value: null })
    expect(parseStimp('fast')).toEqual({ ok: false })
    expect(parseStimp('.')).toEqual({ ok: false })
  })
})

describe('stimpMeta: "Stimp 11" with the round', () => {
  it('whole and half feet', () => {
    expect(stimpMeta(11)).toBe('Stimp 11')
    expect(stimpMeta(10.5)).toBe('Stimp 10.5')
    expect(formatStimp(9)).toBe('9')
  })

  it('nothing when not entered', () => {
    expect(stimpMeta(null)).toBeNull()
    expect(stimpMeta(undefined)).toBeNull()
  })
})

describe('stimpFor: this green, the course stimp, an older putt\'s speed, then 10', () => {
  it('this green wins, ±0.5', () => {
    expect(stimpFor(12, 10, 'slow')).toEqual({ lo: 11.5, mid: 12, hi: 12.5, source: 'hole' })
  })

  it('then the course stimp, ±1, over an older putt\'s speed', () => {
    expect(stimpFor(null, 11, 'fast')).toEqual({ lo: 10, mid: 11, hi: 12, source: 'round' })
  })

  it('then an older putt\'s slow / medium / fast: 8 / 10 / 12, ±2', () => {
    expect(stimpFor(null, null, 'slow')).toEqual({ lo: 6, mid: 8, hi: 10, source: 'putt' })
    expect(stimpFor(null, null, 'medium')).toEqual({ lo: 8, mid: 10, hi: 12, source: 'putt' })
    expect(stimpFor(null, null, 'fast')).toEqual({ lo: 10, mid: 12, hi: 14, source: 'putt' })
  })

  it('neither: a typical 10, 8 to 12, flagged as the default', () => {
    expect(stimpFor(null, null, null)).toEqual({ lo: 8, mid: 10, hi: 12, source: 'default' })
  })

  it('stays within the columns\' 5 to 16', () => {
    expect(stimpFor(16, null, null)).toEqual({ lo: 15.5, mid: 16, hi: 16, source: 'hole' })
    expect(stimpFor(null, 5, null)).toEqual({ lo: 5, mid: 5, hi: 6, source: 'round' })
  })
})

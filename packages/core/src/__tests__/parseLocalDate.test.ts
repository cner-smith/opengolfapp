// Runs under America/Chicago (vitest.config.ts): west of Greenwich is where a
// bare 'YYYY-MM-DD' parsed as UTC lands on the previous day (#914).
import { describe, expect, it } from 'vitest'
import { formatPlayedDate, parseLocalDate } from '../units'

describe('parseLocalDate', () => {
  it('reads a date-only string as local midnight, not UTC', () => {
    const d = parseLocalDate('2026-09-25')
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 8, 25, 0])
    // The bug it replaces, so this test can fail in this zone.
    expect(new Date('2026-09-25').getDate()).toBe(24)
  })

  it('leaves a full timestamp alone', () => {
    expect(parseLocalDate('2026-09-25T18:30:00Z').getTime()).toBe(Date.UTC(2026, 8, 25, 18, 30))
  })

  it('gives an Invalid Date for junk', () => {
    expect(Number.isNaN(parseLocalDate('not a date').getTime())).toBe(true)
  })
})

describe('formatPlayedDate', () => {
  const now = new Date(2026, 11, 14)

  it('prints a list date without the year in the current year', () => {
    expect(formatPlayedDate('2026-11-27', 'list', now)).toBe('Nov 27')
  })

  it('adds the year to a date from another year', () => {
    expect(formatPlayedDate('2025-11-27', 'list', now)).toBe('Nov 27, 2025')
    expect(formatPlayedDate('2025-10-10', 'header', now)).toBe('Fri, Oct 10, 2025')
  })

  it('prints the header form weekday-first, month before day', () => {
    expect(formatPlayedDate('2026-10-09', 'header', now)).toBe('Fri, Oct 9')
  })

  it('reads the date as local, not UTC (#914)', () => {
    expect(formatPlayedDate('2026-01-01', 'list', now)).toBe('Jan 1')
  })

  it('returns junk unchanged', () => {
    expect(formatPlayedDate('soon', 'list', now)).toBe('soon')
  })
})

import { describe, expect, it } from 'vitest'
import { greenWeekSummary, type GreenWeekInput } from './week-summary'

const hef = (hole: number) => ({ course: 'Lake Hefner North', hole })
const kick = (hole: number) => ({ course: 'Kickingbird', hole })
const empty: GreenWeekInput = { weekOf: '24 November', reports: [], hiddenByReports: [], drawings: [], shared: [], outlineOnlyTotal: 40 }

describe('greenWeekSummary', () => {
  it('a quiet week says so, and still gives the standing total', () => {
    const s = greenWeekSummary(empty)
    expect(s.subject).toBe('OGA greens, week of 24 November: quiet')
    expect(s.text).toContain('A quiet week: no reports, drawings or shares.')
    expect(s.text).toContain('40 greens show the outline only.')
  })

  it('counts reports by reason, lists them by course and hole, and names greens the reports hid', () => {
    const s = greenWeekSummary({
      ...empty,
      reports: [
        { green: hef(1), userId: 'u1', reason: 'slopes' },
        { green: hef(1), userId: 'u2', reason: 'slopes' },
        { green: kick(9), userId: 'u3', reason: 'rebuilt' },
      ],
      hiddenByReports: [hef(1)],
    })
    expect(s.subject).toBe('OGA greens, week of 24 November: 3 reports')
    expect(s.text).toContain('Reports: 3 (2 slopes, 1 rebuilt)')
    expect(s.text).toContain('  Kickingbird 9: rebuilt')
    expect(s.text).toContain('  Lake Hefner North 1: slopes ×2')
    expect(s.text).toContain('Slope maps now hidden by two reports: 1\n  Lake Hefner North 1')
  })

  it('counts drawings and the players behind them, and lists shared outlines with their players', () => {
    const s = greenWeekSummary({
      ...empty,
      drawings: [
        { green: hef(1), userId: 'u1' },
        { green: hef(2), userId: 'u1' },
        { green: kick(4), userId: 'u2' },
      ],
      shared: [{ green: kick(4), players: 2 }],
    })
    expect(s.subject).toBe('OGA greens, week of 24 November: 3 drawings, 1 shared')
    expect(s.text).toContain('Outlines drawn: 3 by 2 players')
    expect(s.text).toContain('Shared outlines: 1\n  Kickingbird 4: 2 players')
  })

  it('flags a course with 3+ drawings and an account with 10+ in the week', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ green: kick(i + 1), userId: 'abcdef12-9999' }))
    const s = greenWeekSummary({ ...empty, drawings: [...many, { green: hef(1), userId: 'u2' }] })
    expect(s.text).toContain('Worth a look:')
    expect(s.text).toContain('  Kickingbird: 10 outlines drawn this week')
    expect(s.text).toContain('  One account (abcdef12) drew 10 outlines')
    expect(s.text).not.toContain('Lake Hefner North: ')
  })
})

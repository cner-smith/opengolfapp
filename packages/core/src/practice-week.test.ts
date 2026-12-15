import { describe, expect, it } from 'vitest'
import type { StoredSession } from './practice-plan/storage'
import { pastWeekLine, planWaitLines, weekDoneLine, weekProgress } from './practice-week'

const block = (id: string, minutes: number) => ({ id, order: 0, type: 'blocked' as const, minutes, rationale: '', drill_id: undefined, target: null })
const week: StoredSession[] = [
  { title: 'Range', total_minutes: 70, blocks: [block('a', 30), block('b', 40)] },
  { title: 'Green', total_minutes: 55, blocks: [block('c', 55)] },
]

describe('weekProgress', () => {
  it('sums minutes planned and ticked, and counts finished sessions', () => {
    const p = weekProgress(week, new Set(['a', 'c']))
    expect(p.sessions.map((s) => [s.total, s.done, s.complete])).toEqual([
      [70, 30, false],
      [55, 55, true],
    ])
    expect([p.totalMin, p.doneMin, p.doneSessions, p.weekDone]).toEqual([125, 85, 1, false])
  })

  it('is done only when every session is', () => {
    expect(weekProgress(week, new Set(['a', 'b', 'c'])).weekDone).toBe(true)
    expect(weekProgress([], new Set()).weekDone).toBe(false)
    expect(weekProgress([{ title: 'Empty', total_minutes: 0, blocks: [] }], new Set()).weekDone).toBe(false)
  })
})

describe('week lines', () => {
  it('says a past week in the past tense', () => {
    expect(pastWeekLine(weekProgress(week, new Set()))).toBe('You ran 0 of 2 sessions, 0 of 125 min.')
    expect(pastWeekLine(weekProgress(week.slice(0, 1), new Set(['a'])))).toBe('You ran 0 of 1 session, 30 of 70 min.')
  })

  it('names the sessions by count when the week is done', () => {
    const all = new Set(['a', 'b', 'c'])
    expect(weekDoneLine(weekProgress(week, all))).toBe('Both sessions done, 125 minutes. Leave a note below and next week’s plan reads it.')
    expect(weekDoneLine(weekProgress(week.slice(0, 1), all))).toBe('The session is done, 70 minutes. Leave a note below and next week’s plan reads it.')
    expect(weekDoneLine(weekProgress([...week, week[1]!], all))).toMatch(/^All 3 sessions done, 180 minutes\./)
  })
})

describe('planWaitLines', () => {
  const areas = [
    { key: 'sg_off_tee' as const, label: 'Off the tee', value: 0.4 },
    { key: 'sg_approach' as const, label: 'Approach', value: -0.8 },
    { key: 'sg_around_green' as const, label: 'Around the green', value: null },
    { key: 'sg_putting' as const, label: 'Putting', value: -0.1 },
  ]

  it('names the rounds read (at most the ten the generator digests) and the weakest against the strongest', () => {
    expect(planWaitLines(15, areas)).toEqual([
      'Reading your last 10 rounds',
      'Weighing approach against off the tee',
      'Picking drills for where you practice',
    ])
    expect(planWaitLines(1, areas)[0]).toBe('Reading your last round')
  })

  it('reads the profile when no round has strokes gained, and weighs the whole game with under two areas', () => {
    expect(planWaitLines(0, [])).toEqual([
      'Reading your profile answers',
      'Weighing each part of your game',
      'Picking drills for where you practice',
    ])
    expect(planWaitLines(null, [areas[1]!])[1]).toBe('Weighing each part of your game')
  })
})

import { describe, expect, it } from 'vitest'
import {
  afterUpdateCardLater,
  afterUpdateLaunch,
  coursesByPlays,
  nextUpdateCard,
  parseUpdatePromptState,
  UPDATE_PROMPT_START,
  updateFlagOn,
  updatePromptView,
} from './update-prompt'

const DAY = 86_400_000
const T0 = Date.UTC(2026, 11, 10)

describe('updateFlagOn', () => {
  it('is on only for the platform the file marks true', () => {
    const json = { update2: { android: true, ios: false } }
    expect(updateFlagOn(json, 'android')).toBe(true)
    expect(updateFlagOn(json, 'ios')).toBe(false)
  })
  it('is off for a missing file, HTML from the SPA fallback, or a truthy non-boolean', () => {
    expect(updateFlagOn(null, 'android')).toBe(false)
    expect(updateFlagOn('<!doctype html>', 'android')).toBe(false)
    expect(updateFlagOn({}, 'android')).toBe(false)
    expect(updateFlagOn({ update2: { android: 'yes' } }, 'android')).toBe(false)
  })
})

describe('updatePromptView', () => {
  it('shows nothing while the flag is off, even to a player who never saw it', () => {
    expect(updatePromptView(false, UPDATE_PROMPT_START, T0, true)).toEqual({ launch: false, card: null })
  })
  it('opens on the launch screen once, with no card under it', () => {
    expect(updatePromptView(true, UPDATE_PROMPT_START, T0, true)).toEqual({ launch: true, card: null })
  })
  it('after the launch screen, waits three days, then shows the course card', () => {
    const s = afterUpdateLaunch(UPDATE_PROMPT_START, T0)
    expect(updatePromptView(true, s, T0 + 3 * DAY - 1, true)).toEqual({ launch: false, card: null })
    expect(updatePromptView(true, s, T0 + 3 * DAY, true)).toEqual({ launch: false, card: 'course' })
  })
  it('turns course, scorecard, postcard, course with each Later, three days apart', () => {
    let s = afterUpdateLaunch(UPDATE_PROMPT_START, T0)
    let now = T0
    const seen: (string | null)[] = []
    for (let i = 0; i < 4; i++) {
      now += 3 * DAY
      seen.push(updatePromptView(true, s, now, true).card)
      s = afterUpdateCardLater(s, now)
      expect(updatePromptView(true, s, now + DAY, true).card).toBeNull()
    }
    expect(seen).toEqual(['course', 'scorecard', 'postcard', 'course'])
  })
  it('falls back to the sweep card with no mapped course, and waits while it is looked up', () => {
    const s = afterUpdateLaunch(UPDATE_PROMPT_START, T0)
    expect(updatePromptView(true, s, T0 + 4 * DAY, false).card).toBe('sweep')
    expect(updatePromptView(true, s, T0 + 4 * DAY, null).card).toBeNull()
  })
  it('does not wait on the course lookup for the other cards', () => {
    const s = afterUpdateCardLater(afterUpdateLaunch(UPDATE_PROMPT_START, T0), T0)
    expect(nextUpdateCard(s)).toBe('scorecard')
    expect(updatePromptView(true, s, T0 + 3 * DAY, null).card).toBe('scorecard')
  })
})

describe('parseUpdatePromptState', () => {
  it('round-trips a saved state', () => {
    const s = afterUpdateCardLater(afterUpdateLaunch(UPDATE_PROMPT_START, T0), T0 + DAY)
    expect(parseUpdatePromptState(JSON.stringify(s))).toEqual(s)
  })
  it('starts over on nothing or junk', () => {
    expect(parseUpdatePromptState(null)).toEqual(UPDATE_PROMPT_START)
    expect(parseUpdatePromptState('{oops')).toEqual(UPDATE_PROMPT_START)
    expect(parseUpdatePromptState('{"launchSeen":"yes","cardsLater":-2}')).toEqual(UPDATE_PROMPT_START)
  })
})

describe('coursesByPlays', () => {
  it('orders courses by rounds played, most first, skipping rounds with no course', () => {
    const rounds = [{ course_id: 'a' }, { course_id: 'b' }, { course_id: 'b' }, { course_id: null }, { course_id: 'c' }, { course_id: 'b' }, { course_id: 'c' }]
    expect(coursesByPlays(rounds)).toEqual(['b', 'c', 'a'])
  })
})

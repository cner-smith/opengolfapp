import { describe, expect, it } from 'vitest'
import { belowShotsMessage, nameableScore, readScoreEntry, scoreBelowShots } from '../score-entry'

describe('readScoreEntry', () => {
  it('a cleared cell keeps the stored score instead of saving 0 (#1828)', () => {
    expect(readScoreEntry(0, 5, 1)).toEqual({ kind: 'keep' })
    expect(readScoreEntry(0, 5, 0)).toEqual({ kind: 'keep' })
  })

  it('saves a new score', () => {
    expect(readScoreEntry(4, 0, 0)).toEqual({ kind: 'save', score: 4 })
    expect(readScoreEntry(6, 5, 3)).toEqual({ kind: 'save', score: 6 })
  })

  it('an unchanged score saves nothing', () => {
    expect(readScoreEntry(5, 5, 2)).toEqual({ kind: 'keep' })
  })

  it('refuses a score below the logged shots', () => {
    expect(readScoreEntry(2, 5, 3)).toEqual({ kind: 'belowShots', shots: 3 })
    expect(readScoreEntry(3, 5, 3)).toEqual({ kind: 'save', score: 3 })
  })
})

describe('scoreBelowShots', () => {
  it('matches the 0065 trigger: score < shot rows is refused, equal is fine (#1894)', () => {
    expect(scoreBelowShots(4, 6)).toBe(true)
    expect(scoreBelowShots(5, 6)).toBe(true)
    expect(scoreBelowShots(6, 6)).toBe(false)
    expect(scoreBelowShots(7, 6)).toBe(false)
    expect(scoreBelowShots(0, 1)).toBe(true)
    expect(scoreBelowShots(0, 0)).toBe(false)
  })
})

describe('nameableScore', () => {
  it('names no result for a score below the shot rows (#1897)', () => {
    expect(nameableScore(2, 3)).toBe(0)
    expect(nameableScore(3, 3)).toBe(3)
    expect(nameableScore(5, 3)).toBe(5)
    expect(nameableScore(0, 0)).toBe(0)
  })
})

describe('belowShotsMessage', () => {
  it('names the count when known, in the right number', () => {
    expect(belowShotsMessage(1)).toBe("This hole has 1 shot logged, so its score can't be lower than 1.")
    expect(belowShotsMessage(3)).toBe("This hole has 3 shots logged, so its score can't be lower than 3.")
    expect(belowShotsMessage()).toBe('That score is lower than the shots logged on this hole.')
  })
})

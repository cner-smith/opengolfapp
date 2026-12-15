import { describe, expect, it } from 'vitest'
import { readScoreEntry } from '../score-entry'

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


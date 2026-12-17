import { describe, expect, it } from 'vitest'
import { liveCardScore } from '../round'

describe('liveCardScore', () => {
  it('counts a finished hole', () => {
    expect(liveCardScore({ score: 5, finished_at: '2026-12-14T10:00:00Z' })).toEqual({ score: 5, running: null })
  })
  it('holds an unfinished hole as a running count, whichever hole is being played', () => {
    // #1806: hole 3 left after its tee shot read as score 1, "4 under so far".
    expect(liveCardScore({ score: 1, finished_at: null })).toEqual({ score: null, running: 1 })
  })
  it('shows nothing for an unplayed or missing row', () => {
    expect(liveCardScore({ score: 0, finished_at: null })).toEqual({ score: null, running: null })
    expect(liveCardScore({ score: null, finished_at: null })).toEqual({ score: null, running: null })
    expect(liveCardScore(undefined)).toEqual({ score: null, running: null })
  })
})

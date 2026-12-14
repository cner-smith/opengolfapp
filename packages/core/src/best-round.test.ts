import { describe, expect, it } from 'vitest'
import { bestRound } from './best-round'

const r = (id: string, total_score: number | null, extra: object = {}) => ({ id, played_at: `2026-11-${id.padStart(2, '0')}`, total_score, ...extra })
const partial = { hole_count: 18, hole_scores: [{ score: 4, holes: { number: 1 } }] }

describe('bestRound', () => {
  it('finds the lowest whole-round score in the window, newest first in', () => {
    expect(bestRound([r('3', 90), r('2', 84), r('1', 88)])).toMatchObject({ id: '2', score: 84, of: 3, isNewest: false })
  })

  it('says when the newest round is the best', () => {
    expect(bestRound([r('3', 82), r('2', 84)])).toMatchObject({ id: '3', isNewest: true })
  })

  it('gives a tie to the newer round', () => {
    expect(bestRound([r('3', 84), r('2', 84)])).toMatchObject({ id: '3', isNewest: true })
  })

  it('leaves out partial rounds and unscored ones', () => {
    expect(bestRound([r('4', 40, partial), r('3', 0), r('2', 86), r('1', 88)])).toMatchObject({ id: '2', of: 2, isNewest: true })
  })

  it('reads only the newest `window` whole rounds', () => {
    expect(bestRound([r('3', 90), r('2', 88), r('1', 70)], 2)).toMatchObject({ id: '2', of: 2 })
  })

  it('is null under two whole rounds', () => {
    expect(bestRound([r('1', 80)])).toBeNull()
  })
})

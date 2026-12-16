import { describe, expect, it } from 'vitest'
import { resumeHoleFromScores } from '../round'

describe('resumeHoleFromScores (#1850)', () => {
  const holes = Array.from({ length: 18 }, (_, i) => ({ id: `h${i + 1}`, number: i + 1 }))
  const done = '2026-12-15T12:00:00Z'

  it('reads hole numbers through the hole ids, in any row order', () => {
    const scores = [
      { hole_id: 'h5', score: 2, finished_at: null },
      { hole_id: 'h1', score: 4, finished_at: done },
      { hole_id: 'h4', score: 5, finished_at: done },
      { hole_id: 'h2', score: 4, finished_at: done },
      { hole_id: 'h3', score: 3, finished_at: done },
      { hole_id: 'h6', score: null, finished_at: null },
    ]
    expect(resumeHoleFromScores(holes, scores, 18)).toBe(5)
  })

  it('leaves out a row whose hole is not in the list', () => {
    const scores = [
      { hole_id: 'h1', score: 4, finished_at: done },
      { hole_id: 'gone', score: 4, finished_at: done },
      { hole_id: null, score: 4, finished_at: done },
    ]
    expect(resumeHoleFromScores(holes, scores, 18)).toBe(2)
  })

  it('a fresh round opens on hole 1', () => {
    expect(resumeHoleFromScores(holes, [], 18)).toBe(1)
  })
})

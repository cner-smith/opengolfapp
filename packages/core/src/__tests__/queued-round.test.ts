import { describe, expect, it } from 'vitest'
import { nextShotNumber, overlayQueuedScores } from '../live-ball'
import { resumeHoleFromScores } from '../round'

describe('overlayQueuedScores (#1812)', () => {
  const rows = [
    { id: 'a', hole_id: 'h2', score: 4 as number | null, putts: 2 as number | null, finished_at: '2026-12-22T12:00:00Z' as string | null },
    { id: 'b', hole_id: 'h3', score: 0, putts: 0, finished_at: null },
  ]

  it('a score still on the phone wins over the server row; other holes stand', () => {
    const out = overlayQueuedScores(rows, [
      { hole_score_id: 'b', patch: '{"score":1,"putts":0}' },
      { hole_score_id: 'b', patch: '{"score":2}' },
    ])
    expect(out[1]).toEqual({ ...rows[1], score: 2, putts: 0 })
    expect(out[0]).toBe(rows[0])
  })

  it('Resume opens the hole whose shots never reached the server', () => {
    const holes = Array.from({ length: 18 }, (_, i) => ({ id: `h${i + 1}`, number: i + 1 }))
    const server = [{ ...rows[0]!, finished_at: null }, rows[1]!]
    expect(resumeHoleFromScores(holes, server, 18)).toBe(2)
    const queued = [{ hole_score_id: 'b', patch: '{"score":2,"putts":0}' }]
    expect(resumeHoleFromScores(holes, overlayQueuedScores(server, queued), 18)).toBe(3)
  })

  it('skips a corrupt patch and one for another round', () => {
    const out = overlayQueuedScores(rows, [
      { hole_score_id: 'b', patch: '{oops' },
      { hole_score_id: 'b', patch: 'null' },
      { hole_score_id: 'elsewhere', patch: '{"score":9}' },
    ])
    expect(out).toEqual(rows)
  })
})

describe('nextShotNumber (#1812)', () => {
  it('follows the shots stored on the phone when the screen has not loaded them', () => {
    expect(nextShotNumber(1, [1, 2])).toBe(3)
  })
  it('follows the screen when the earlier shots are only on the server', () => {
    expect(nextShotNumber(4, [])).toBe(4)
    expect(nextShotNumber(4, [3])).toBe(4)
  })
})

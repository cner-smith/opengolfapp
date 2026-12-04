import { describe, expect, it } from 'vitest'
import {
  approachByDistance,
  computeDetailedStats,
  scoringDistribution,
  scoringStats,
  type DetailedHoleScore,
  type DetailedRound,
} from '../stats'

// Only the fields these stats read; the rest of each row is irrelevant here.
type Shot = NonNullable<DetailedHoleScore['shots']>[number]
const shot = (n: number, lie: string, yards: number | null, extra: Partial<Shot> = {}) =>
  ({ id: `s${n}`, shot_number: n, lie_type: lie, distance_to_target: yards, ob: false, penalty: false, ...extra }) as Shot
const round = (r: Partial<DetailedRound>) => ({ id: 'r', hole_count: null, ...r }) as DetailedRound
const holeScore = (hs: Partial<DetailedHoleScore>) => ({ id: 'hs', gir: null, putts: null, ...hs }) as DetailedHoleScore
const par4 = { id: 'h', number: 13, par: 4, pin_lat: null, pin_lng: null } as DetailedHoleScore['holes']

describe('a live round still being played (2.0 bug hunt #1)', () => {
  // Sam's DEV round 9229b707: hole 13 has a running score of 2 after two
  // shots, the second a 112 yd approach, and the round is not ended.
  const inProgress = (finished_at: string | null, completed_at: string | null = null) =>
    round({
      completed_at,
      total_score: null,
      hole_scores: [
        holeScore({
          score: 2,
          finished_at,
          holes: par4,
          shots: [shot(1, 'tee', 380), shot(2, 'fairway', 112)],
        }),
      ],
    })
  const band100 = (r: DetailedRound) => approachByDistance([r], 15).find((b) => b.key === 'b100_150')!

  it('skips a hole the player has not finished: no fake eagle, no approach "holed" from 112 yd', () => {
    expect(scoringDistribution([inProgress(null)]).total).toBe(0)
    expect(scoringStats([inProgress(null)]).avgPar4).toBeNull()
    expect(band100(inProgress(null)).shots).toBe(0)
    expect(computeDetailedStats([inProgress(null)], 15).holesPlayed).toBe(0)
  })

  it('counts the hole once the end-of-hole review finished it', () => {
    const r = inProgress('2026-12-03T14:00:00Z')
    expect(scoringDistribution([r]).slices.find((s) => s.key === 'eagleOrBetter')!.count).toBe(1)
    expect(band100(r).shots).toBe(1)
  })

  it('counts every scored hole once the round has ended', () => {
    expect(scoringDistribution([inProgress(null, '2026-12-03T15:00:00Z')]).total).toBe(1)
  })
})

describe('approachByDistance under 50 yd', () => {
  it('books a 40 yd approach in a 30–50 yd band, so the bands add up', () => {
    // Par 4: drive, 40 yd approach to 10 ft, putt holed. 40 yd sits below the
    // approach table's first key: APPROACH[15][50] = 3.1. SG = 3.1 − PUTT[15][10] 1.65 − 1 = 0.45.
    const result = approachByDistance(
      [
        round({
          completed_at: '2026-12-03T15:00:00Z',
          hole_scores: [
            holeScore({
              score: 3,
              holes: par4,
              shots: [
                shot(1, 'tee', 380),
                shot(2, 'fairway', 40),
                shot(3, 'green', null, { putt_distance_ft: 10, putt_result: 'made' }),
              ],
            }),
          ],
        }),
      ],
      15,
    )
    const band = result.find((b) => b.key === 'b30_50')!
    expect([band.minYards, band.maxYards]).toEqual([30, 50])
    expect(band.shots).toBe(1)
    expect(band.avgSg).toBeCloseTo(0.45, 5)
  })
})

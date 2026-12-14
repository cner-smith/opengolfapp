import { isPartialRound } from './round'

// The best (lowest) whole-round score among the newest `window` whole, scored
// rounds (passed newest first, as the lists hold them), for the "your best of
// the last N" beat (#1620, #1723, #1647). A tie goes to the newer round. Null
// under two such rounds: a best of one says nothing.
export interface BestRound {
  id: string
  playedAt: string
  score: number
  course: string | null
  /** How many whole rounds it is the best of. */
  of: number
  /** It is the newest whole round in the window. */
  isNewest: boolean
}

export function bestRound(
  rounds: readonly {
    id: string
    played_at: string
    total_score: number | null
    hole_scores?: Parameters<typeof isPartialRound>[0]
    hole_count?: number | null
    courses?: { name: string | null } | null
  }[],
  window = 20,
): BestRound | null {
  const whole = rounds
    .filter((r) => (r.total_score ?? 0) > 0 && !isPartialRound(r.hole_scores, r.hole_count))
    .slice(0, window)
  if (whole.length < 2) return null
  const best = whole.reduce((b, r) => (r.total_score! < b.total_score! ? r : b))
  return {
    id: best.id,
    playedAt: best.played_at,
    score: best.total_score!,
    course: best.courses?.name ?? null,
    of: whole.length,
    isNewest: best === whole[0],
  }
}

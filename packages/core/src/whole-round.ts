import { roundHolesPlayed, type HoleScoreForCount } from './round'

// A Whole round (CONTEXT.md): a 9-hole or an 18-hole round with every hole
// finished. Round-level numbers (average score, best round, SG per 18 holes,
// the "Last N rounds" window) read only whole rounds (#911); a short round's
// holes still feed the per-hole stats. Scores never mix lengths: a 45 over
// nine holes is not averaged with 90s (owner, #1926).

export interface WholeRoundInput {
  hole_scores?: readonly HoleScoreForCount[] | null
  hole_count?: number | null
}

export type WholeRoundLength = 9 | 18

// The length of a whole round, or null when the round isn't one. The round's
// own count decides (rounds.hole_count, any 1-18, #727), on any course: a
// planned 9 on an 18-hole course played through is a 9-hole round (owner,
// #1926), an 18 on a 9-hole course (the nine twice) an 18. Short of its own
// count (an 18 ended after 9), or a 3, 6 or 12, is no whole round. A bare total
// (no rows) reads its stored count, else 18, as an import of a full card.
export function wholeRoundLength(round: WholeRoundInput): WholeRoundLength | null {
  const c = roundHolesPlayed(round.hole_scores, round.hole_count)
  if (c != null && c.played < c.of) return null
  const of = c?.of ?? round.hole_count ?? 18
  return of === 9 || of === 18 ? of : null
}

export function isWholeRound(round: WholeRoundInput): boolean {
  return wholeRoundLength(round) != null
}

// Strokes gained per 18 holes over the whole rounds that have a value: the
// total over those rounds ÷ the holes they played × 18, so a 9-hole round
// neither halves nor doubles the figure (#1926). null when none has one (a
// gap, never 0).
export function sgPer18<T extends WholeRoundInput>(
  rounds: readonly T[],
  value: (r: T) => number | null | undefined,
): number | null {
  let total = 0
  let holes = 0
  for (const r of rounds) {
    const v = value(r)
    const length = wholeRoundLength(r)
    if (v == null || length == null) continue
    total += v
    holes += length
  }
  return holes > 0 ? (total / holes) * 18 : null
}

// A round's own strokes gained put on the 18-hole scale (a 9's doubled), for
// the round-by-round lines that sit beside the per-18 averages.
export function roundSGPer18(round: WholeRoundInput, sg: number | null): number | null {
  const length = wholeRoundLength(round)
  return sg == null || length == null ? null : (sg * 18) / length
}

// How the round-level captions name the whole rounds they cover: "14 rounds",
// "14 rounds and 2 nines", "2 nines" (a 9-hole round is "a nine" to a golfer).
export function wholeRoundsPhrase(rounds: readonly WholeRoundInput[]): string {
  let eighteens = 0
  let nines = 0
  for (const r of rounds) {
    const length = wholeRoundLength(r)
    if (length === 18) eighteens++
    else if (length === 9) nines++
  }
  const parts = [
    eighteens > 0 ? `${eighteens} round${eighteens === 1 ? '' : 's'}` : null,
    nines > 0 ? `${nines} nine${nines === 1 ? '' : 's'}` : null,
  ]
  return parts.filter(Boolean).join(' and ')
}

// "Last N rounds" runs back to the n-th most recent WHOLE round (#932), 9s and
// 18s alike: short rounds inside the span stay (their holes feed per-hole
// stats), ones past it don't use up a slot. Fewer than n whole rounds = everything.
export function wholeRoundWindow<T extends WholeRoundInput>(rounds: readonly T[], n: number): T[] {
  let whole = 0
  const end = rounds.findIndex((r) => isWholeRound(r) && ++whole === n)
  return end === -1 ? [...rounds] : rounds.slice(0, end + 1)
}

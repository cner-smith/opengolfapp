import { isWholeRound, sgPer18, wholeRoundsPhrase, type WholeRoundInput } from './whole-round'

export type SGBreakdownKey =
  | 'sg_off_tee'
  | 'sg_approach'
  | 'sg_around_green'
  | 'sg_putting'

export interface SGBreakdownEntry {
  key: SGBreakdownKey
  /** null when no round has the category: a gap, never 0 (owner rule, 2026-11-09). */
  value: number | null
}

export interface SGBreakdownResult {
  breakdown: SGBreakdownEntry[]
  maxAbs: number
}

export interface SGRoundLike extends WholeRoundInput {
  sg_off_tee: number | null
  sg_approach: number | null
  sg_around_green: number | null
  sg_putting: number | null
}

const SG_BREAKDOWN_KEYS: readonly SGBreakdownKey[] = [
  'sg_off_tee',
  'sg_approach',
  'sg_around_green',
  'sg_putting',
] as const

// Each category per 18 holes over the whole rounds (sgPer18, #1926): a
// 9-hole round counts as half a round. A round that isn't whole is skipped,
// so pass whole rounds (both callers do). maxAbs is the true peak magnitude over
// the counted categories; UI consumers that need a non-zero scale should
// compose with barScale().
export function sgBreakdown(rounds: readonly SGRoundLike[]): SGBreakdownResult {
  const breakdown: SGBreakdownEntry[] = SG_BREAKDOWN_KEYS.map((key) => {
    const value = sgPer18(rounds, (r) => r[key])
    return { key, value: value == null ? null : Number(value.toFixed(2)) }
  })
  const maxAbs = Math.max(...breakdown.map((b) => Math.abs(b.value ?? 0)), 0)
  return { breakdown, maxAbs }
}

// The strokes-gained captions' "last 14 rounds and 2 nines": only the whole
// rounds sgBreakdown reads, those with a value in any category. A round of
// scores with no shots has none, so it stays out of the caption as it does
// out of the numbers (#1933).
export function sgCoversPhrase(rounds: readonly SGRoundLike[]): string {
  const read = rounds.filter((r) => isWholeRound(r) && SG_BREAKDOWN_KEYS.some((key) => r[key] != null))
  return read.length > 0 ? `last ${wholeRoundsPhrase(read)}` : 'no rounds with tracked shots yet'
}

// Presentation-only: floors maxAbs at 0.5 so a diverging-bar chart keeps a
// visible scale when every SG category averages near zero. Not for domain
// callers — they should read sgBreakdown's true maxAbs.
export function barScale(maxAbs: number): number {
  return Math.max(maxAbs, 0.5)
}

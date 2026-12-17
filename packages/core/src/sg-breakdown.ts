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

export interface SGRoundLike {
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

// maxAbs is the true peak magnitude over the counted categories; UI consumers
// that need a non-zero scale should compose with barScale().
export function sgBreakdown(rounds: SGRoundLike[]): SGBreakdownResult {
  const breakdown: SGBreakdownEntry[] = SG_BREAKDOWN_KEYS.map((key) => {
    const values = rounds
      .map((r) => r[key])
      .filter((v): v is number => v != null)
    if (values.length === 0) return { key, value: null }
    return { key, value: Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)) }
  })
  const maxAbs = Math.max(...breakdown.map((b) => Math.abs(b.value ?? 0)), 0)
  return { breakdown, maxAbs }
}

// Presentation-only: floors maxAbs at 0.5 so a diverging-bar chart keeps a
// visible scale when every SG category averages near zero. Not for domain
// callers — they should read sgBreakdown's true maxAbs.
export function barScale(maxAbs: number): number {
  return Math.max(maxAbs, 0.5)
}

import { isWholeRound, roundSGPer18, wholeRoundLength, type WholeRoundInput } from './whole-round'
import { sgFinding } from './sg-finding'
import { sgBreakdown, type SGBreakdownKey, type SGRoundLike } from './stats'
import type { PlanCategory } from './practice-plan/types'

// The strokes-gained summary Home, the web Dashboard and both Practice screens
// lead with: the newest 20 whole rounds (9s and 18s), each category per 18
// holes, the finding, total SG, average score per length and the
// round-by-round total SG trend.

export interface HomeSummaryRound extends SGRoundLike, WholeRoundInput {
  played_at: string
  sg_total: number | null
  total_score: number | null
}

export interface HomeSummaryArea {
  key: SGBreakdownKey
  label: string
  /** null = no round in the window has this category (not counted, never 0). */
  value: number | null
}

export interface HomeSummary<T> {
  /** The newest 20 whole rounds, 9-hole and 18-hole, newest first. */
  whole: T[]
  areas: HomeSummaryArea[]
  /** Peak |average| over the areas, for the bar scale. */
  maxAbs: number
  /** Sum of the counted areas' averages; null when none is counted. */
  totalSG: number | null
  /** Over 18-hole rounds with a real score; total_score 0 is the "no score
   *  yet" sentinel. A 9-hole round's total never joins it (#1926). */
  avgScore: number | null
  /** The 9-hole rounds' own average, null when the window has none scored. */
  nine: { avgScore: number; rounds: number } | null
  /** Total SG per round on the 18-hole scale (a 9's doubled), oldest to
   *  newest; a round with no SG is not a point. */
  trend: { date: string; sg: number }[]
  /** null when no category is counted. */
  finding: string | null
}

const WINDOW = 20

// The four strokes-gained categories as every screen names them.
export const SG_AREAS: readonly { key: SGBreakdownKey; label: string }[] = [
  { key: 'sg_off_tee', label: 'Off the tee' },
  { key: 'sg_approach', label: 'Approach' },
  { key: 'sg_around_green', label: 'Around the green' },
  { key: 'sg_putting', label: 'Putting' },
]

export function homeSummary<T extends HomeSummaryRound>(rounds: readonly T[]): HomeSummary<T> {
  // Short rounds stay out (#911, #1907); 9s join the SG per 18 holes (#1926).
  const whole = rounds.filter(isWholeRound).slice(0, WINDOW)
  const { breakdown } = sgBreakdown(whole)
  // A category no round has is a gap, not counted (owner ruling, 2026-11-09).
  const areas = SG_AREAS.map(({ key, label }) => ({
    key,
    label,
    value: breakdown.find((b) => b.key === key)!.value,
  }))
  const counted = areas
    .filter((a): a is HomeSummaryArea & { value: number } => a.value != null)
    .sort((a, b) => b.value - a.value)
  const nines = averageScore(whole, 9)
  return {
    whole,
    areas,
    maxAbs: Math.max(0, ...counted.map((a) => Math.abs(a.value))),
    totalSG: counted.length > 0 ? counted.reduce((s, a) => s + a.value, 0) : null,
    avgScore: averageScore(whole, 18)?.avgScore ?? null,
    nine: nines,
    trend: [...whole].reverse().flatMap((r) => {
      const sg = roundSGPer18(r, r.sg_total)
      return sg == null ? [] : [{ date: r.played_at, sg }]
    }),
    finding: counted.length > 0 ? sgFinding(counted[counted.length - 1]!, counted[0]!, 'every part') : null,
  }
}

// The 9-hole rounds' line beside the 18-hole Average score (#1926).
export function nineHoleAverageLine(nine: { avgScore: number; rounds: number }): string {
  return `9-hole average ${nine.avgScore.toFixed(1)} · ${nine.rounds} round${nine.rounds === 1 ? '' : 's'}`
}

// The average total over the whole rounds of one length with a real score.
function averageScore(
  rounds: readonly HomeSummaryRound[],
  length: 9 | 18,
): { avgScore: number; rounds: number } | null {
  const scores = rounds.flatMap((r) => (wholeRoundLength(r) === length && (r.total_score ?? 0) > 0 ? [r.total_score!] : []))
  return scores.length > 0 ? { avgScore: scores.reduce((a, b) => a + b, 0) / scores.length, rounds: scores.length } : null
}

/** A practice plan's focus area's strokes gained per 18 holes over the summary's
 *  window (the number the plan's finding leads with); null = not counted. */
export function focusAreaSG(areas: readonly HomeSummaryArea[], category: PlanCategory): number | null {
  const key: SGBreakdownKey = `sg_${category}`
  return areas.find((a) => a.key === key)?.value ?? null
}

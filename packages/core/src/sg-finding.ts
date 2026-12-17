// The one-line finding over a player's strokes gained by category, as Home,
// Stats and Practice lead with it.

/** One SG category's per-round average, with its display label ("Approach"). */
export interface SGFindingArea {
  label: string
  value: number
}

/**
 * "Approach costs you 1.3 strokes a round; off the tee gains you 0.7." The
 * strength is named when it is a different category gaining 0.05 or more.
 * When nothing costs, the two screens speak differently:
 * - 'every part' (Home): a weakest above −0.05 (one that rounds to 0.0, #911)
 *   reads "Every part of your game is gaining strokes; putting leads at 0.9 a
 *   round."
 * - 'softest area' (Stats): a weakest within ±0.05 (it rounds to 0.0, #1185)
 *   reads "Approach is your softest area, about even"; from +0.05 it is "still
 *   gaining 0.2 a round"; from −0.05 it costs. Then the strength.
 */
export function sgFinding(
  weakest: SGFindingArea,
  strongest: SGFindingArea | null,
  noLeak: 'every part' | 'softest area',
): string {
  if (noLeak === 'every part' && weakest.value > -0.05) {
    const lead = strongest ?? weakest
    return `Every part of your game is gaining strokes; ${lead.label.toLowerCase()} leads at ${lead.value.toFixed(1)} a round.`
  }
  const opening =
    weakest.value <= -0.05
      ? `${weakest.label} costs you ${Math.abs(weakest.value).toFixed(1)} strokes a round`
      : weakest.value < 0.05
        ? `${weakest.label} is your softest area, about even`
        : `${weakest.label} is your softest area, still gaining ${weakest.value.toFixed(1)} a round`
  return strongest && strongest.label !== weakest.label && strongest.value >= 0.05
    ? `${opening}; ${strongest.label.toLowerCase()} gains you ${strongest.value.toFixed(1)}.`
    : `${opening}.`
}

/**
 * The practice plan's stored insight for "Why this plan", under the page's
 * finding. Null with no finding (the insight leads the page instead) and when
 * it only repeats the finding: a plan can store the finding as its insight,
 * written from an older window, so its numbers can differ (#1818). A first
 * sentence that says "<category> costs/gains you N" about a category the
 * finding says the same of is dropped; the rest shows.
 */
export function insightUnderFinding(finding: string | null, insight: string | null | undefined): string | null {
  const said = insight?.trim()
  if (!finding || !said || said === finding.trim()) return null
  const [first, rest] = splitFirstSentence(said)
  const told = new Set(costsAndGains(finding))
  if (!costsAndGains(first).some((claim) => told.has(claim))) return said
  return rest || null
}

/** "A costs you 1.0 strokes a round. B." → ["A costs you 1.0 strokes a round.", "B."]; a decimal point never ends one. */
function splitFirstSentence(text: string): [string, string] {
  const end = text.search(/[.!?](\s|$)/)
  if (end < 0) return [text, '']
  return [text.slice(0, end + 1), text.slice(end + 1).trim()]
}

/** Each "<category> costs|gains you <number>" clause as "category|verb", lower-cased. */
function costsAndGains(text: string): string[] {
  return text.split(';').flatMap((clause) => {
    const m = clause.trim().match(/^(.+?) (costs|gains) you \d/i)
    return m ? [`${m[1]!.toLowerCase()}|${m[2]!.toLowerCase()}`] : []
  })
}

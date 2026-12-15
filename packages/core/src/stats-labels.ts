import { formatClubLabel } from './constants'

// Labels for the 'Misses and lies' lists (#1639), shared so both apps print
// the same words. Split from stats.ts (file cap).

/** A stored enum value in sentence case: 'push_right' → 'Push right'. */
export function formatEnumLabel(value: string): string {
  const words = value.replace(/_/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** A shot result as a list label: 'ob' → 'OB', 'push_right' → 'Push right'. */
export function formatMissLabel(result: string): string {
  return result === 'ob' ? 'OB' : formatEnumLabel(result)
}

/** A club as a list label: formatClubLabel with a capital on a word name
 *  ('driver' → 'Driver', 'sw' and '7i' stay as they are). */
export function formatClubName(club: string): string {
  return formatClubLabel({ club_type: club }).replace(/^[a-z]{3,}/, (w) => w.charAt(0).toUpperCase() + w.slice(1))
}

/** A shot count as a list caption: '1 shot', '13 shots'. */
export function formatShotCount(n: number): string {
  return `${n} shot${n === 1 ? '' : 's'}`
}

/** How shots from a lie or slope tend to finish, in words rather than the raw
 *  result-quality average (-1 bad … 1 solid), which read as strokes gained.
 *  `worst` marks the list's lowest entry. */
export function resultQualityWord(avgQuality: number, worst: boolean): string {
  if (avgQuality <= -0.15) return worst ? 'costs most' : 'costs some'
  if (avgQuality < 0.15) return 'about even'
  return 'mostly solid'
}

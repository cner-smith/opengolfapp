// Green speed (#1873): rounds.green_stimp, a stimpmeter reading in feet. The
// player enters it at round setup or in the round's details; null = Not sure.

export const STIMP_MIN = 7
export const STIMP_MAX = 14
/** Where the first press from Not sure lands, either way: a typical green. */
export const STIMP_START = 10

export const GREEN_SPEED_CAPTION = 'If the course posts a stimp reading, enter it. Leave it on Not sure otherwise.'

/** One press of the stepper: half a foot, kept within 7–14. From Not sure, either key starts at 10. */
export function stepStimp(current: number | null, dir: 1 | -1): number {
  if (current == null) return STIMP_START
  const next = Math.round((current + dir * 0.5) * 2) / 2
  return Math.min(STIMP_MAX, Math.max(STIMP_MIN, next))
}

/** "11", "10.5". */
export function formatStimp(stimp: number): string {
  return Number.isInteger(stimp) ? String(stimp) : stimp.toFixed(1)
}

/** The round's meta line part, "Greens: 11"; null when not entered. */
export function greensMeta(stimp: number | null | undefined): string | null {
  return stimp == null ? null : `Greens: ${formatStimp(stimp)}`
}

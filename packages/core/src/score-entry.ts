// What a score typed on the scorecard does when the cell is left (#1817, #1828).
// hole_scores.score is NOT NULL and 0 is the "not entered yet" seed, so a blank
// or 0 entry puts the stored score back rather than saving 0. A score below the
// hole's logged shots is refused here, before the DB refuses it (0065).
export type ScoreEntry =
  | { kind: 'keep' }
  | { kind: 'save'; score: number }
  | { kind: 'belowShots'; shots: number }

/** The DB rule (0065 hole_score_not_below_shots): a hole's score may not be
 *  lower than its count of shot rows. Every row counts, penalty and OB rows
 *  included (an OB row is one row however many strokes it costs). */
export function scoreBelowShots(score: number, shotRows: number): boolean {
  return score < shotRows
}

/** The score the review sheet may name (headline, pencil mark):
 *  none (0) while it is below the shot rows, since that score can't be saved
 *  (#1897). */
export function nameableScore(score: number, shotRows: number): number {
  return scoreBelowShots(score, shotRows) ? 0 : score
}

export function readScoreEntry(typed: number, stored: number, shots: number): ScoreEntry {
  if (!(typed > 0) || typed === stored) return { kind: 'keep' }
  if (scoreBelowShots(typed, shots)) return { kind: 'belowShots', shots }
  return { kind: 'save', score: typed }
}

/** The DB's own refusal (0065) arrives without the count, when the app's
 *  shot list is stale. */
export const BELOW_SHOTS_ERROR_CODE = '23514'

export function belowShotsMessage(shots?: number): string {
  if (shots === undefined) return 'That score is lower than the shots logged on this hole.'
  return `This hole has ${shots} ${shots === 1 ? 'shot' : 'shots'} logged, so its score can't be lower than ${shots}.`
}

/** The review sheet's line under a score it can't save: none (stepped down
 *  to 0), or one below the shot rows. */
export function reviewScoreMessage(score: number, shotRows: number): string {
  return score <= 0 ? 'Enter your score for this hole.' : belowShotsMessage(shotRows)
}

/** The review sheet's soft line over a seeded score the last row doesn't
 *  hole (reviewScoreUnchecked): Save stays on. */
export const REVIEW_SCORE_CHECK_MESSAGE = "This hole didn't end on a putt, so check your score."

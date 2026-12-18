// The end-of-hole review's rules over its rows: replays, the score tickers and
// row edits. Split from round.ts at its 1000-line cap; both review sheets (web
// and mobile) and both saves share them.

import { isPuttShot, obCount, type ReviewedShotRow } from './round'
import { nameableScore } from './score-entry'
import { REPLAY_YARDS } from './sg-calculator'
import type { GeoPoint as LatLng } from './shot-dispersion-geo'
import { haversineYards } from './units'

// A shot played from within REPLAY_YARDS of where an OB or a penalty shot was
// played is its replay (CONTEXT.md Replay): the same test SG uses (#1094). The
// live dock reads it on a Mark's yardage from the last start.
export function playedAsReplay(penalized: boolean, yardsFromThatStart: number): boolean {
  return penalized && yardsFromThatStart <= REPLAY_YARDS
}

// Whether shot `index` is the hole's first, or a replay of it through any run
// of re-tees: the shot it replaces keeps its category, as SG reads it
// (perShotSG, #1094), so the live ruler opens a re-tee on the Tee ruler
// (#1910). `starts` = the hole's shot starts in order; the shot after the
// last one starts at `ball`. `obs[i]` = shot i went OB or took a penalty.
export function firstShotOrReplay(
  starts: readonly LatLng[],
  obs: readonly boolean[],
  index: number,
  ball: LatLng | null,
): boolean {
  for (let i = index; i > 0; i--) {
    const from = starts[i - 1]
    const at = i < starts.length ? starts[i] : ball
    if (!from || !at || !playedAsReplay(obs[i - 1] === true, haversineYards(from.lat, from.lng, at.lat, at.lng))) return false
  }
  return true
}

type ReplayRowFields = Pick<ReviewedShotRow, 'shotResult' | 'penalty' | 'startLat' | 'startLng'>

function replays(prev: ReplayRowFields, row: Pick<ReviewedShotRow, 'startLat' | 'startLng'>): boolean {
  if (prev.startLat == null || prev.startLng == null || row.startLat == null || row.startLng == null) return false
  return playedAsReplay(
    prev.shotResult === 'ob' || !!prev.penalty,
    haversineYards(prev.startLat, prev.startLng, row.startLat, row.startLng),
  )
}

// A shot followed by its replay finished out of bounds or in the hazard, not
// where the next shot starts (CONTEXT.md Out of bounds): the replay starts at
// its own start, so start → next start reads ~0 yd (#1908).
function withoutFinish<R extends ReviewedShotRow>(row: R): R {
  return { ...row, endLat: null, endLng: null, distanceYards: null }
}

// A replay after an OB or a penalty (stroke and distance) is played from that
// shot's spot, so it keeps that shot's lie: buildInitialRows reads a re-tee as
// rough (#1098). The shot it replaces has no known finish, and its club was
// guessed from that ~0 yd (a lob wedge off the tee, #1908): it takes the
// replay's club, the same shot played again. Run after the OB / penalty flags
// are on the rows and before the live round's own answers (applyCapturedShots),
// so a club the player picked wins over the replay's guess.
export function withReplays<R extends ReviewedShotRow>(rows: R[]): R[] {
  const out: R[] = []
  for (const row of rows) {
    const prev = out[out.length - 1]
    if (prev && replays(prev, row)) {
      out[out.length - 1] = { ...withoutFinish(prev), club: row.club }
      out.push({ ...row, lieType: prev.lieType })
    } else out.push(row)
  }
  return out
}

// Whether the review may take the hole as holed out: its last row is a putt.
// Finish hole can come with the ball still out on the hole (#1909), so a last
// full shot is not assumed to have gone in.
export function lastRowHoled(rows: readonly Pick<ReviewedShotRow, 'lieType'>[]): boolean {
  const last = rows[rows.length - 1]
  return !!last && isPuttShot(last.lieType)
}

// The strokes the rows account for: each row, plus each OB and Penalty stroke
// (the tickers' count, below).
function loggedStrokes(rows: readonly ReviewTallyRow[]): number {
  return rows.length + obCount(rows) + rows.filter((r) => r.penalty).length
}

// The saved score says the rows are the whole hole: the last one went in, even
// a chip-in or an ace that the rows can't show (#1909). A higher score has
// strokes the rows lack.
export function holedOutByScore(rows: readonly ReviewTallyRow[], score: number): boolean {
  return rows.length > 0 && score === loggedStrokes(rows)
}

// The end-of-hole review's Score / Putts / Penalties tickers, which become the
// hole_scores values on save. Both review sheets (web and mobile) keep them
// in step with the rows through these. A stroke-and-distance OB and a Penalty
// key stroke have no row of their own, so each is worth one stroke on Score
// and Penalties beside its shot's row (#839, #1039); Putts counts green-lie
// rows (isPuttShot). The player can set any ticker by hand, so edits move
// them by transitions (a re-picked value is a no-op), never by recount.
// Score 0 (stepped down to it) is no score: the sheet asks for one before Save.
export interface ReviewTally {
  score: number
  putts: number
  penalties: number
}

export type ReviewTallyRow = Pick<ReviewedShotRow, 'lieType' | 'shotResult' | 'penalty'>

// Seeds from OB only, not the Penalty flag: no review opens on rows that
// already carry a stored penalty today (a saved hole can't be re-reviewed,
// #1042). Score seeds with the rows' strokes even when the last row isn't a
// putt (owner, #1909 follow-up): the sheet then asks the player to check it
// (reviewScoreUnchecked) rather than to type one.
export function seedReviewTally(rows: readonly ReviewTallyRow[]): ReviewTally {
  const obs = obCount(rows)
  return {
    score: rows.length + obs,
    putts: rows.filter((r) => isPuttShot(r.lieType)).length,
    penalties: obs,
  }
}

// Finish hole can come with the ball still out on the hole (#1909): with the
// last row not a putt, the seeded score may lack strokes. Until the player
// sets the Score by hand (or the last row becomes a putt), the sheet says
// check the score and names none: no eagle from 329 yd out.
export function reviewScoreUnchecked(
  rows: readonly Pick<ReviewedShotRow, 'lieType'>[],
  scoreSetByHand: boolean,
): boolean {
  return rows.length > 0 && !lastRowHoled(rows) && !scoreSetByHand
}

// The score the review sheet may name (headline, pencil mark): none (0)
// while it is unchecked or can't be saved (nameableScore).
export function reviewNamedScore(
  score: number,
  rows: readonly Pick<ReviewedShotRow, 'lieType'>[],
  scoreSetByHand: boolean,
): number {
  return reviewScoreUnchecked(rows, scoreSetByHand) ? 0 : nameableScore(score, rows.length)
}

// Steps apply one at a time, each floored at 0, in the order the sheets
// always applied them (OB, then penalty), so a hand-set 0 behaves as before.
export function applyReviewRowEdit(
  tally: ReviewTally,
  before: ReviewTallyRow,
  after: ReviewTallyRow,
): ReviewTally {
  const ob = Number(after.shotResult === 'ob') - Number(before.shotResult === 'ob')
  const pen = Number(!!after.penalty) - Number(!!before.penalty)
  const putt = Number(isPuttShot(after.lieType)) - Number(isPuttShot(before.lieType))
  return {
    score: floorAdd(floorAdd(tally.score, ob), pen),
    putts: floorAdd(tally.putts, putt),
    penalties: floorAdd(floorAdd(tally.penalties, ob), pen),
  }
}

// Matches what the delete_shot RPC re-tallies server-side: the row's stroke,
// plus its OB and Penalty strokes, plus a putt for a green-lie row.
export function applyReviewRowDelete(tally: ReviewTally, row: ReviewTallyRow): ReviewTally {
  const penaltyStrokes = Number(row.shotResult === 'ob') + Number(!!row.penalty)
  return {
    score: floorAdd(tally.score, -1 - penaltyStrokes),
    putts: floorAdd(tally.putts, -Number(isPuttShot(row.lieType))),
    penalties: floorAdd(tally.penalties, -penaltyStrokes),
  }
}

function floorAdd(n: number, delta: number): number {
  return Math.max(0, n + delta)
}

// Puts an edited row in place. When the edit newly flags the row OB or
// penalty and the next row is its replay, the replay keeps this row's lie
// (#1098) and this row loses its finish (#1908); the club stays the player's.
// Nothing re-pairs ends: a row's end is the next row's start by construction
// (ADR 0001) and no review control moves a start. A control that does must
// re-pair the previous row's end.
export function reviewRowsAfterEdit<R extends ReviewedShotRow>(
  rows: readonly R[],
  idx: number,
  next: R,
): R[] {
  const before = rows[idx]
  const penalized =
    (next.shotResult === 'ob' && before?.shotResult !== 'ob') ||
    (!!next.penalty && !before?.penalty)
  const out = rows.slice()
  out[idx] = next
  const following = out[idx + 1]
  if (penalized && following && replays(next, following)) {
    out[idx] = withoutFinish(next)
    out[idx + 1] = { ...following, lieType: next.lieType }
  }
  return out
}

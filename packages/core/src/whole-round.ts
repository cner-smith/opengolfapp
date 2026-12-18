import { roundHolesPlayed, type HoleScoreForCount } from './round'

// A Whole round (CONTEXT.md): every hole of the COURSE is a finished hole.
// Round-level numbers (average score, best round, SG per round, the "Last N
// rounds" window) compare only across whole rounds (#911); a short round's
// holes still feed the per-hole stats.

export interface WholeRoundInput {
  hole_scores?: readonly HoleScoreForCount[] | null
  hole_count?: number | null
  /** back_nine = the course's holes past 9 that aren't a replay of the front
   *  nine (loop_of, #1326), at most one: the queries embed
   *  `courses(back_nine:holes(number))` filtered to number > 9, loop_of null,
   *  limit 1. Absent when not loaded. */
  courses?: { back_nine?: readonly { number: number }[] | null } | null
}

// The round played every hole its course has (#1907). Judged against the
// course, not rounds.hole_count, which can be any 1-18 (#727): 3 holes of an
// 18 played through are not whole. Courses come in 9 or 18 (inferHoleCount),
// so with the course unknown a count under 9, or between 9 and 18, is short of
// any course; a 9 with the course unknown stays whole, as before. An 18 on a
// 9-hole course (the nine played twice) is whole. A round with no rows (a bare
// total) counts as whole.
export function isWholeRound(round: WholeRoundInput): boolean {
  const c = roundHolesPlayed(round.hole_scores, round.hole_count)
  if (c == null) return true
  if (c.played < c.of) return false
  const backNine = round.courses?.back_nine
  const courseHoles = backNine != null ? (backNine.length > 0 ? 18 : 9) : c.of <= 9 ? 9 : 18
  return c.of >= courseHoles
}

// "Last N rounds" runs back to the n-th most recent WHOLE round (#932):
// short rounds inside the span stay (their holes feed per-hole stats), ones
// past it don't use up a slot. Fewer than n whole rounds = everything.
export function wholeRoundWindow<T extends WholeRoundInput>(rounds: readonly T[], n: number): T[] {
  let whole = 0
  const end = rounds.findIndex((r) => isWholeRound(r) && ++whole === n)
  return end === -1 ? [...rounds] : rounds.slice(0, end + 1)
}

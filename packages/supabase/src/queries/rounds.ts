import type { OgaSupabaseClient } from '../client'
import type { Database } from '../types'
import { SHOT_COLUMNS } from './shots'

type RoundInsert = Database['public']['Tables']['rounds']['Insert']
type RoundUpdate = Database['public']['Tables']['rounds']['Update']

// Explicit column list for the rounds row — drops audit columns and
// `notes` (not displayed in any list/detail view today). Pair with
// SHOT_COLUMNS for the nested shots() join so the stats/detail payload
// no longer ships every audit column for every shot in every round.
// Single literal so supabase-js's select-type inference doesn't collapse
// to GenericStringError.
// Just enough per hole for @oga/core's isWholeRound / roundHolesPlayed —
// round-level stats and the "partial" badge need the played-hole count (#911),
// against the round's hole_count (#727), which the list queries also select.
// The list queries also select created_at for isStaleEmptyRound (#1055).
const HOLE_COUNT_EMBED = 'hole_scores(score, holes(number))' as const

// Whether the round's course has a back nine, for @oga/core's isWholeRound
// (#1907): a Whole round plays every hole of the COURSE, so 9 holes of an 18
// isn't one. `back_nine:holes(number)` in the courses embed, cut by
// withBackNine to one hole past 9 that isn't a 9-hole course's replay of its
// front nine (loop_of, #1326): one row per round, not the course's 18.
const BACK_NINE = 'back_nine:holes(number)' as const

type BackNineFilters<B> = {
  gt(column: string, value: unknown): B
  is(column: string, value: boolean | null): B
  limit(count: number, options: { referencedTable: string }): B
}

function withBackNine<B extends BackNineFilters<B>>(builder: B): B {
  return builder
    .gt('courses.back_nine.number', 9)
    .is('courses.back_nine.loop_of', null)
    .limit(1, { referencedTable: 'courses.back_nine' })
}

const ROUND_COLUMNS = 'id, user_id, course_id, played_at, tee_color, total_score, total_putts, fairways_hit, fairways_total, gir, sg_off_tee, sg_approach, sg_around_green, sg_putting, sg_total, course_tee_id, score_differential, capture_mode, completed_at, hole_count' as const

export function getRounds(client: OgaSupabaseClient, userId: string, limit = 20) {
  return withBackNine(
    client
      .from('rounds')
      .select(`${ROUND_COLUMNS}, created_at, courses(name, city, state, facilities(name), ${BACK_NINE}), ${HOLE_COUNT_EMBED}`)
      .eq('user_id', userId)
      .order('played_at', { ascending: false })
      .limit(limit),
  )
}

// Belt-and-suspenders: every read/mutation on user-owned tables takes a
// userId and filters on it in addition to RLS, so a missing or misconfigured
// policy can't silently expose another user's data.
export function getRound(
  client: OgaSupabaseClient,
  roundId: string,
  userId: string,
) {
  return client
    .from('rounds')
    .select(
      `${ROUND_COLUMNS}, green_stimp, courses(name, city, state, lat, lng, facilities(name)), hole_scores(*, holes(*), shots(${SHOT_COLUMNS}))`,
    )
    .eq('id', roundId)
    .eq('user_id', userId)
    .single()
}

export function createRound(client: OgaSupabaseClient, round: RoundInsert) {
  return client.from('rounds').insert(round).select().single()
}

export function updateRound(
  client: OgaSupabaseClient,
  roundId: string,
  updates: RoundUpdate,
  userId: string,
) {
  return client
    .from('rounds')
    .update(updates)
    .eq('id', roundId)
    .eq('user_id', userId)
    .select()
    .single()
}

export function deleteRound(
  client: OgaSupabaseClient,
  roundId: string,
  userId: string,
) {
  return client.from('rounds').delete().eq('id', roundId).eq('user_id', userId)
}

export function getRecentSGData(client: OgaSupabaseClient, userId: string, limit = 10) {
  return withBackNine(
    client
      .from('rounds')
      .select(
        `id, played_at, completed_at, sg_off_tee, sg_approach, sg_around_green, sg_putting, sg_total, total_score, tee_color, courses(name, ${BACK_NINE}), hole_count, ${HOLE_COUNT_EMBED}`,
      )
      .eq('user_id', userId)
      .not('sg_total', 'is', null)
      .order('played_at', { ascending: false })
      .limit(limit),
  )
}

// Rounds the practice-plan engine can read: ANY SG column set. Same filter as
// the generate-practice-plan Edge Function, so the Practice screen's "update
// your plan" prompt (#1056) agrees with the function's based_on_rounds.
export function countRoundsWithSG(client: OgaSupabaseClient, userId: string) {
  return client
    .from('rounds')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .or(
      'sg_off_tee.not.is.null,sg_approach.not.is.null,sg_around_green.not.is.null,sg_putting.not.is.null',
    )
}

// The planner's course search: which of these courses the player has a round on.
// One row per round, so it pages past PostgREST's 1000-row cap.
export async function getRoundCourseIds(client: OgaSupabaseClient, userId: string, courseIds: string[]) {
  const PAGE = 1000
  const found = new Set<string>()
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client
      .from('rounds')
      .select('id, course_id')
      .eq('user_id', userId)
      .in('course_id', courseIds)
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) return { data: null, error }
    for (const r of data) found.add(r.course_id)
    if (data.length < PAGE) return { data: found, error: null }
  }
}

// List views include in-progress rounds; the SG dashboard intentionally
// keeps getRecentSGData (only rounds with computed SG).
export function getRecentRounds(client: OgaSupabaseClient, userId: string, limit = 10) {
  return withBackNine(
    client
      .from('rounds')
      .select(
        `id, played_at, completed_at, created_at, sg_off_tee, sg_approach, sg_around_green, sg_putting, sg_total, total_score, tee_color, courses(name, ${BACK_NINE}), hole_count, ${HOLE_COUNT_EMBED}`,
      )
      .eq('user_id', userId)
      .order('played_at', { ascending: false })
      .limit(limit),
  )
}

// Minimal projection for the all-rounds list screen (caps at 500). Drops the
// per-category SG columns (off_tee/approach/around_green/putting) — only the
// home SG breakdown reads those; the list shows total score + total SG only.
export function getRoundsList(client: OgaSupabaseClient, userId: string, limit = 500) {
  return withBackNine(
    client
      .from('rounds')
      .select(`id, played_at, created_at, completed_at, total_score, sg_total, tee_color, courses(name, ${BACK_NINE}), hole_count, ${HOLE_COUNT_EMBED}`)
      .eq('user_id', userId)
      .order('played_at', { ascending: false })
      .limit(limit),
  )
}

// Rounds with full hole-score and shot detail nested. Used by the stats
// page to compute per-band, per-club, and per-lie aggregates client-side.
//
// Stats consume only (number, par, pin_lat, pin_lng) from the joined
// holes — pin_* drives the proximity fallback when hole_scores has no
// per-round pin override. The join used to pull holes(*), shipping
// tee_lat/tee_lng/yards/stroke_index/id/course_id for every hole on
// every round (18 × 20 = 360 rows of unused columns per stats page
// load). Narrow projection cuts ~60% of the per-hole payload.
export function getRoundsWithDetails(
  client: OgaSupabaseClient,
  userId: string,
  limit = 20,
) {
  return withBackNine(
    client
      .from('rounds')
      .select(
        `${ROUND_COLUMNS}, courses(name, ${BACK_NINE}), hole_scores(*, holes(number, par, pin_lat, pin_lng), shots(${SHOT_COLUMNS}))`,
      )
      .eq('user_id', userId)
      .order('played_at', { ascending: false })
      .limit(limit),
  )
}

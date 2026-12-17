import * as SecureStore from 'expo-secure-store'
import { DEFAULT_HANDICAP, calculateHandicapIndex, finishRoundPlan, handicapIndexStorable, shouldAskForReview } from '@oga/core'
import {
  getCourseTees,
  getHoleScoresForRound,
  getHoleTeesForCourse,
  getHolesForCourse,
  getShotsForRound,
  updateProfile,
  updateRound,
} from '@oga/supabase'
import type { Database } from '@oga/supabase'
import { supabase, timeoutError } from './supabase'
import { syncPendingShots } from './sync'
import { dropRoundCaches } from './offlineCache'
import { clearScreenCache } from './screenCache'
import { logDiag } from './db'

type HoleScoreRow = Database['public']['Tables']['hole_scores']['Row']
type ShotRow = Database['public']['Tables']['shots']['Row']
type HoleRow = Database['public']['Tables']['holes']['Row']

interface CompleteArgs {
  roundId: string
  courseId: string
  userId: string
  handicap: number | null
}

// Mobile twin of apps/web/src/hooks/useCompleteRound: drains the pending
// shot queue, reads the round, writes what core finishRoundPlan works out,
// stamps completed_at, and recomputes the handicap index. completed_at is what
// marks the round finalized — it removes it from the home-screen Resume
// banner and routes it to the read-only summary (total_score may be null
// when no scores were entered).
export async function completeRound({
  roundId,
  courseId,
  userId,
  handicap,
}: CompleteArgs): Promise<void> {
  // Drain the pending queue before reading shots. syncPendingShots joins
  // an in-flight background run (#651), so this genuinely waits for the
  // final hole's shots instead of no-oping while a save-triggered sync
  // holds the lock. The caller (handleEndRound) has already drained,
  // re-checked pendingCount, and made the player acknowledge any rows
  // that still can't reach the server — so a failed sync here proceeds by
  // design: finalizing over what synced is the acknowledged fallback. A
  // timeout is different (#1112): the network is stalled, so every read and
  // write below would time out too. Stop now with the retryable message.
  if ((await syncPendingShots().catch(() => undefined))?.timedOut) throw timeoutError()

  const [holesRes, holeScoresRes, shotsRes, teesRes, holeTeesRes, roundRes] = await Promise.all([
    getHolesForCourse(supabase, courseId),
    getHoleScoresForRound(supabase, roundId),
    getShotsForRound(supabase, roundId, userId),
    getCourseTees(supabase, courseId),
    getHoleTeesForCourse(supabase, courseId),
    supabase
      .from('rounds')
      .select('course_tee_id, tee_color, hole_count')
      .eq('id', roundId)
      .single(),
  ])
  if (holesRes.error) throw holesRes.error
  // Nothing is written yet, so a failed round read fails the finish (retryable)
  // rather than going on without the round's tee and stamping course_tee_id null.
  if (roundRes.error) throw roundRes.error
  if (holeScoresRes.error) throw holeScoresRes.error
  if (shotsRes.error) throw shotsRes.error
  // The tee's pars feed every number below (#1456): fail (retryable) rather than finish on holes.par.
  if (holeTeesRes.error) throw holeTeesRes.error

  const holeScoreRows = (holeScoresRes.data ?? []) as Array<
    HoleScoreRow & { holes?: HoleRow | null }
  >
  const roundTee = roundRes.data
  const plan = finishRoundPlan({
    holes: holesRes.data ?? [],
    holeScores: holeScoreRows.map(({ holes: _h, ...rest }) => rest),
    shots: (shotsRes.data ?? []) as unknown as ShotRow[],
    tees: teesRes.data ?? [],
    holeTees: holeTeesRes.data ?? [],
    courseTeeId: roundTee.course_tee_id,
    teeColor: roundTee.tee_color,
    roundHoleCount: roundTee.hole_count,
    handicap: handicap ?? DEFAULT_HANDICAP,
  })

  if (plan.inferUpserts.length > 0) {
    const { error: inferError } = await supabase
      .from('hole_scores')
      .upsert(plan.inferUpserts, { onConflict: 'id' })
    if (inferError) throw inferError
  }
  if (plan.sgRows.length > 0) {
    const { error: sgError } = await supabase
      .from('hole_scores')
      .upsert(plan.sgRows, { onConflict: 'id' })
    if (sgError) throw sgError
  }

  const { error: roundError } = await updateRound(
    supabase,
    roundId,
    { ...plan.roundPatch, completed_at: new Date().toISOString() },
    userId,
  )
  if (roundError) throw roundError
  // The finalize rewrites totals/SG that home, list, and stats render —
  // drop every cached screen so none serves the pre-finalize version (#599).
  clearScreenCache()
  // A finalized round is no longer resumable offline (#993).
  void dropRoundCaches(userId, (id) => id === roundId)

  // ---- Handicap index recompute --------------------------------------
  // Once this round contributes a differential, re-derive the WHS index
  // from the most recent 20 and write it to the profile. Below 3 total
  // differentials calculateHandicapIndex returns null and the entered
  // value stands. Mirrors web; this is what makes a mobile player's index
  // become a calculated "WHS index" rather than staying "Provisional".
  if (plan.differential != null) {
    const { data: recentDiffs, error: diffsError } = await supabase
      .from('rounds')
      .select('score_differential')
      .eq('user_id', userId)
      .not('score_differential', 'is', null)
      .order('played_at', { ascending: false })
      .limit(20)
    // The round is already finalized above — a failure in the index
    // recompute must not surface as "End round failed" (#711 secondary
    // bug: a corrupt differential could push the index past the profiles
    // CHECK floor and throw here). Warn and move on; the next completed
    // round recomputes over the same data.
    if (diffsError) {
      if (__DEV__) console.warn('[completeRound] differentials fetch failed', diffsError)
      return
    }
    const diffs = (recentDiffs ?? [])
      .map((r) => r.score_differential)
      .filter((d): d is number => d != null)
    const newIndex = calculateHandicapIndex(diffs)
    if (newIndex == null) return
    // Past the profiles CHECK (handicap_range, -10..54) the update fails and
    // the old index stays (#1883): skip it, and log either failure, never
    // silently.
    if (!handicapIndexStorable(newIndex)) {
      logDiag('handicap_recompute_out_of_range', { index: newIndex, diffs: diffs.length })
      console.error('[completeRound] recomputed handicap index out of range, not saved', newIndex)
      return
    }
    const { error: profileError } = await updateProfile(supabase, userId, {
      handicap_index: newIndex,
    })
    if (profileError) {
      logDiag('handicap_recompute_failed', { msg: profileError })
      console.error('[completeRound] handicap index update failed', profileError.message)
    }
  }
}

const REVIEW_ASKED_KEY = 'oga_store_review_asked'
// The flag is written only after requestReview resolves, so two quick calls
// (End round then Save SG, or a double tap) would both see it unset.
let reviewAskInFlight = false

// The stores' own review sheet, once per install, after the player's third
// ended round (owner 2026-12-04). Call it after the round has ended, never
// during one. The stores decide whether the sheet shows (quotas, already
// reviewed, TestFlight) and never say, so "asked" means we called
// requestReview and it resolved. Every failure is silent: this must never
// get in the way of ending a round.
export async function askForStoreReviewOnce(userId: string): Promise<void> {
  if (reviewAskInFlight) return
  reviewAskInFlight = true
  try {
    const alreadyAsked = (await SecureStore.getItemAsync(REVIEW_ASKED_KEY)) != null
    if (alreadyAsked) return
    const { count, error } = await supabase
      .from('rounds')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .not('completed_at', 'is', null)
    if (error || count == null) return
    if (!shouldAskForReview({ endedRounds: count, alreadyAsked })) return
    // Imported here, not at the top: the module's JS calls requireNativeModule
    // on load and throws in a binary built before it was added (the old dev
    // client), which a top-level import would turn into a crash.
    const StoreReview = await import('expo-store-review')
    // Only the native sheet: requestReview's JS falls back to opening a store
    // URL from the app config when the native call is missing, never wanted.
    const available = await StoreReview.isAvailableAsync()
    logDiag('store_review', { endedRounds: count, available })
    if (!available) return
    await StoreReview.requestReview()
    await SecureStore.setItemAsync(REVIEW_ASKED_KEY, new Date().toISOString())
    logDiag('store_review_requested')
  } catch (err) {
    logDiag('store_review_failed', { msg: String(err) })
  } finally {
    reviewAskInFlight = false
  }
}

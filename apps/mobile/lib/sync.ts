import { Alert, AppState, DeviceEventEmitter } from 'react-native'
import { uuid } from 'expo-modules-core'
import NetInfo from '@react-native-community/netinfo'
import { BELOW_SHOTS_ERROR_CODE, planInsertReplay } from '@oga/core'
import {
  allShotsForHoleScore,
  deleteHoleScorePatches,
  deleteShotEnd,
  deleteShotInsert,
  enqueueHoleScorePatch,
  listHoleScorePatches,
  listPendingShots,
  listShotEnds,
  listShotInserts,
  logDiag,
  markShotBroken,
  markShotSynced,
  shiftLocalShotsAfter,
  updatePendingShotPayload,
  type HoleScorePatch,
  type PendingShot,
  type PendingShotInsert,
  type ShotPayload,
} from './db'
import { isNetworkTimeout, supabase, withinTimeout } from './supabase'

// Module-scope lock: the promise of the active run IS the lock. It
// prevents two concurrent runs from racing the same SQLite rows, and a
// second caller JOINS the in-flight run instead of getting a silent
// { synced: 0, failed: 0 } no-op — completeRound used to read that
// no-op as "queue drained" and finalize totals/SG over shots the
// concurrent save-triggered background sync was still inserting (#651).
// The timestamp + TTL guards against joining a zombie run (e.g. a fetch
// hung without a timeout): past the TTL a fresh run starts instead —
// same recovery the old boolean lock had.
let activeRun: Promise<SyncResult> | null = null
let activeRunSince = 0
const LOCK_TTL_MS = 30_000
const CHUNK_SIZE = 50
const RETRY_DELAY_MS = 2_000

// timedOut: a request hit the 15 s timeout and the run stopped there (#1112).
// Callers that need the server (OB, move, delete, End round) stop too.
type SyncResult = { synced: number; failed: number; timedOut?: boolean }

// Upsert on the client-generated PK (#652): a retry whose first attempt
// committed server-side but lost the response (course LTE) re-sends the
// same ids and lands on DO UPDATE instead of duplicating shots. The local
// payload is always the freshest copy of the row while it's pending, so
// the conflict-update path is a safe no-op-or-refresh. Shots RLS is a
// single FOR-ALL-own-rows policy, so the update arm passes.
async function insertChunk(payloads: ShotPayload[]) {
  return supabase.from('shots').upsert(payloads, { onConflict: 'id' }).select('id')
}

// Postgres class 22 (data exception) and 23 (integrity constraint —
// 23505 unique violation, 23503 FK violation) rejections are
// deterministic: the same payload gets the same refusal on every retry,
// so retrying forever just blocks the queue. Everything else — network
// drop (empty code), 5xx, expired-JWT PGRST301 — is treated as transient
// and stays pending; quarantining rows on an auth hiccup would eat the
// whole queue.
function isPermanentError(error: { code?: string } | null | undefined): boolean {
  const code = error?.code ?? ''
  return code.startsWith('22') || code.startsWith('23')
}

// Per-row fallback for a chunk the server permanently rejected (#652).
// Chunks insert atomically, so one poison row (e.g. 23505 on
// unique(hole_score_id, shot_number), FK gone after a web-side delete)
// used to fail all ≤50 rows — and every future sync pass — forever.
// Inserting one row at a time isolates the poison: deterministic
// rejections are quarantined, everything else syncs or stays pending.
async function syncRowsIndividually(
  rows: PendingShot[],
  payloads: ShotPayload[],
  sent: string[],
): Promise<{ synced: number; failed: number; timedOut?: boolean }> {
  let synced = 0
  let failed = 0
  for (let j = 0; j < rows.length; j++) {
    const row = rows[j]
    const payload = payloads[j]
    if (!row || !payload?.id) {
      failed += 1
      continue
    }
    const { data, error } = await insertChunk([payload])
    if (isNetworkTimeout(error)) {
      failed += rows.length - j // stalled: the rest stay pending for the next trigger
      return { synced, failed, timedOut: true }
    }
    if (!error && data && data.length === 1) {
      await markShotSynced(row.local_id, payload.id, sent[j]!)
      synced += 1
    } else if (isPermanentError(error)) {
      // eslint-disable-next-line no-console
      console.error(
        '[sync/poison] quarantining local_id=%d code=%s msg=%s',
        row.local_id,
        error?.code,
        error?.message,
      )
      await markShotBroken(row.local_id)
      logDiag('sync_quarantine', { localId: row.local_id, code: error?.code ?? null })
      failed += 1
    } else {
      // Transient mid-fallback — leave pending for the next trigger.
      failed += 1
    }
  }
  return { synced, failed }
}

// Fired when a sync run ends, whatever started it, so a screen showing the
// queue (Home's sync line, #1632) can re-count.
export const SYNC_DONE_EVENT = 'oga:syncDone'

export function syncPendingShots(): Promise<SyncResult> {
  if (activeRun && Date.now() - activeRunSince <= LOCK_TTL_MS) {
    return activeRun
  }
  if (activeRun) {
    // eslint-disable-next-line no-console
    console.warn('[sync] stale run detected, starting fresh')
    logDiag('sync_stale_lock')
  }
  const run = runSync().finally(() => {
    // Only clear if a stale-run replacement hasn't already taken over.
    if (activeRun === run) activeRun = null
    DeviceEventEmitter.emit(SYNC_DONE_EVENT)
  })
  activeRun = run
  activeRunSince = Date.now()
  return run
}

async function runSync(): Promise<SyncResult> {
  let synced = 0
  let failed = 0
  // Signed out, RLS turns every read into [] and every update into 0 rows
  // with no error — which the patch drain reads as "row gone" and deletes
  // (score/putts/finished_at lost). Nothing can land without a session, so
  // leave the whole queue for the next trigger after sign-in.
  // Bounded (#1892): with an expired token getSession retries the refresh for
  // up to 30 s, and End round waits on this run. A timeout stops it as a
  // stalled network does: the queue is left as it is.
  const auth = await withinTimeout(supabase.auth.getSession())
  const userId = auth.data?.session?.user.id
  if (!userId) return { synced, failed, timedOut: isNetworkTimeout(auth.error) }
  const t0 = Date.now()
  // Queued adds first: the holes they're on are left out of the plain pass
  // below until insert_shot has run for them.
  if ((await replayShotInserts(userId)).timedOut) {
    logDiag('sync_end', { synced, failed, ms: Date.now() - t0, timedOut: true })
    return { synced, failed, timedOut: true }
  }
  const pending = await listPendingShots(userId)
  logDiag('sync_start', { pending: pending.length })
  for (let i = 0; i < pending.length; i += CHUNK_SIZE) {
    const chunk = pending.slice(i, i + CHUNK_SIZE)
    // Parallel arrays: payloads[j] parsed from validRows[j]. The
    // success loop below must map against validRows, NOT chunk — a
    // corrupt row skipped here would otherwise shift every later row
    // onto the wrong remote id (#652).
    const validRows: PendingShot[] = []
    const payloads: ShotPayload[] = []
    // The stored JSON each payload was read from: a row is marked synced only
    // if it still holds it after the upload.
    const sent: string[] = []
    for (const row of chunk) {
      let payload: ShotPayload
      try {
        payload = JSON.parse(row.payload) as ShotPayload
      } catch (e) {
        // Malformed pending payload — quarantine so sync stops retrying
        // it forever on every reconnect (#292).
        // eslint-disable-next-line no-console
        console.error(
          '[db/payload-corrupt] local_id=%d msg=%s',
          row.local_id,
          (e as Error).message,
        )
        void markShotBroken(row.local_id)
        failed += 1
        continue
      }
      let stored = row.payload
      if (!payload.id) {
        // Rows queued before insertPendingShot started generating
        // client ids (#652): assign one and persist it so every future
        // retry re-sends the same PK instead of minting a fresh id.
        payload.id = uuid.v4()
        stored = JSON.stringify(payload)
        await updatePendingShotPayload(row.local_id, stored)
      }
      validRows.push(row)
      payloads.push(payload)
      sent.push(stored)
    }
    if (payloads.length === 0) continue
    let { data, error } = await insertChunk(payloads)
    // A stalled network: retrying or draining now would only stack more
    // 15 s waits onto the action waiting on this run. Leave it all queued.
    if (isNetworkTimeout(error)) {
      logDiag('sync_end', { synced, failed, ms: Date.now() - t0, timedOut: true })
      return { synced, failed, timedOut: true }
    }
    if (error && !isPermanentError(error)) {
      // Single retry after a short delay. Transient network/server
      // hiccups (intermittent connectivity, brief 5xx) are common
      // mid-round; one retry covers most without burning bandwidth.
      // On second failure the chunk stays in the pending queue —
      // markShotSynced never runs, so rows will be picked up by the
      // next NetInfo reconnect / AppState foreground / manual call.
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS))
      const retry = await insertChunk(payloads)
      data = retry.data
      error = retry.error
      if (isNetworkTimeout(error)) {
        logDiag('sync_end', { synced, failed, ms: Date.now() - t0, timedOut: true })
        return { synced, failed, timedOut: true }
      }
    }
    if (error && isPermanentError(error)) {
      const perRow = await syncRowsIndividually(validRows, payloads, sent)
      synced += perRow.synced
      failed += perRow.failed
      if (perRow.timedOut) {
        logDiag('sync_end', { synced, failed, ms: Date.now() - t0, timedOut: true })
        return { synced, failed, timedOut: true }
      }
      continue
    }
    if (error || !data) {
      // eslint-disable-next-line no-console
      console.warn('[sync] chunk failed after retry, leaving pending:', error?.message ?? 'no data')
      failed += validRows.length
      continue
    }
    // Reconcile by the client-generated id rather than trusting
    // response ordering — every payload carries its id by this point.
    const returnedIds = new Set(data.map((r) => r.id))
    for (let j = 0; j < validRows.length; j++) {
      const row = validRows[j]
      const payload = payloads[j]
      if (row && payload?.id && returnedIds.has(payload.id)) {
        await markShotSynced(row.local_id, payload.id, sent[j]!)
        synced += 1
      } else {
        failed += 1
      }
    }
  }
  let timedOut = false
  await drainShotEnds(userId).catch((err) => {
    timedOut = isNetworkTimeout(err)
    // eslint-disable-next-line no-console
    console.warn('[sync/shot-ends] drain failed, leaving queued:', err)
    logDiag('sync_ends_failed', { msg: err })
  })
  if (!timedOut) await drainHoleScorePatches(userId).catch((err) => {
    timedOut = isNetworkTimeout(err)
    // eslint-disable-next-line no-console
    console.warn('[sync/hole-scores] drain failed, leaving queued:', err)
    logDiag('sync_patches_failed', { msg: err })
  })
  logDiag('sync_end', { synced, failed, ms: Date.now() - t0, timedOut })
  return { synced, failed, timedOut }
}

// "Add a shot" saved on the phone (2026-11-28): queueInsertedShot gave the
// added shot its phone number and moved the hole's later local shots up one,
// so the hole's queued rows only match the server once insert_shot (0061) has
// run. Per hole, oldest add first:
// core planInsertReplay plans it; this runs the steps.
//   1. Drop adds whose shot the server already has: insert_shot committed but
//      the app died before the local delete. (insert_shot is idempotent on
//      p_id too, so a replay could never add the shot twice.)
//   2. Rewind: upload the hole's pending rows (not the added shots) with the
//      numbers they have on the server before the adds (core
//      rewindInsertNumbers), in one request, so each add's shot-it-goes-after
//      is on the server, and set the score to the queued score minus the adds
//      left. insert_shot raises it by one per add, and 0065 refuses a score
//      below the hole's rows.
//   3. insert_shot for each add: the later shots move up one, the shot lands
//      at after + 1. The server's numbers are now the phone's; the plain pass
//      then uploads the hole's rows (the added shots' full payloads included)
//      onto the same numbers, and the hole's patches drain.
// A network or server hiccup holds the hole for the next trigger. A refusal no
// retry can fix (the shot an add goes after isn't on the server, a constraint
// error) sets just that add apart and lets the rest of the hole sync.
async function replayShotInserts(userId: string): Promise<{ timedOut: boolean }> {
  const inserts = await listShotInserts(userId)
  if (inserts.length === 0) return { timedOut: false }
  const { data: landed, error } = await supabase
    .from('shots')
    .select('id')
    .in('id', inserts.map((i) => i.client_id))
  if (isNetworkTimeout(error)) return { timedOut: true }
  if (error) {
    logDiag('insert_replay_held', { step: 'check', msg: error })
    return { timedOut: false }
  }
  const onServer = new Set((landed ?? []).map((r) => r.id))
  const byHole = new Map<string, PendingShotInsert[]>()
  for (const ins of inserts) byHole.set(ins.hole_score_id, [...(byHole.get(ins.hole_score_id) ?? []), ins])
  for (const [holeScoreId, adds] of byHole) {
    if ((await replayHoleInserts(holeScoreId, adds, onServer)) === 'timeout') return { timedOut: true }
  }
  return { timedOut: false }
}

async function replayHoleInserts(
  holeScoreId: string,
  queuedAdds: PendingShotInsert[],
  onServer: ReadonlySet<string>,
): Promise<'ok' | 'held' | 'timeout'> {
  const local = (await allShotsForHoleScore(holeScoreId)).flatMap((row) => {
    try {
      const p = JSON.parse(row.payload) as ShotPayload
      return p.id ? [{ row, p: p as ShotPayload & { id: string } }] : []
    } catch {
      return []
    }
  })
  const byId = new Map(local.map((l) => [l.p.id, l.p]))
  const score = await queuedScore(holeScoreId)
  const plan = planInsertReplay(
    local.map((l) => ({
      id: l.p.id,
      shotNumber: l.p.shot_number,
      pending: l.row.status === 'pending',
      startLat: l.p.start_lat ?? null,
      startLng: l.p.start_lng ?? null,
      distanceToTarget: l.p.distance_to_target ?? null,
    })),
    queuedAdds.map((a) => ({ id: a.client_id, after: a.after_id })),
    onServer,
    score.score,
  )
  for (const id of plan.drop) await deleteShotInsert(id)
  if (plan.calls.length === 0 && plan.unplayable.length === 0) return 'ok'
  const held = (step: string, msg: unknown) => {
    logDiag('insert_replay_held', { step, msg })
    return 'held' as const
  }
  const localIdOf = new Map(local.map((l) => [l.p.id, l.row.local_id]))
  for (const id of plan.unplayable) await quarantineAdd(id, localIdOf.get(id), 'no start')
  if (plan.rewind.length > 0) {
    const rows = plan.rewind.map((r) => ({ ...byId.get(r.id)!, shot_number: r.shotNumber }))
    const { error } = await insertChunk(rows)
    if (isNetworkTimeout(error)) return 'timeout'
    if (error && !isPermanentError(error)) return held('rewind', error)
    if (error) {
      // One row the server will never take (a number another device holds, a
      // value out of range): set just that one apart, as the plain pass does.
      for (const row of rows) {
        const { error: rowErr } = await insertChunk([row])
        if (isNetworkTimeout(rowErr)) return 'timeout'
        if (rowErr && !isPermanentError(rowErr)) return held('rewind', rowErr)
        if (rowErr) {
          const localId = localIdOf.get(row.id!)
          if (localId != null) await markShotBroken(localId)
          logDiag('sync_quarantine', { localId: localId ?? null, code: rowErr.code ?? null, step: 'rewind' })
        }
      }
    }
  }
  if (plan.score != null && !(await roundCompleted(score.roundId))) {
    const { error } = await supabase.from('hole_scores').update({ score: plan.score }).eq('id', holeScoreId)
    if (isNetworkTimeout(error)) return 'timeout'
    if (error && !isPermanentError(error)) return held('score', error)
    // Refused for good (0065: below the rows the server has): the calls still
    // add their strokes, and the drain sends the queued score after.
    if (error) logDiag('insert_replay_score_refused', { code: error.code ?? null })
  }
  for (const call of plan.calls) {
    const { error } = await supabase.rpc('insert_shot', {
      p_id: call.id,
      p_after_shot_id: call.afterId,
      p_start_lat: call.startLat,
      p_start_lng: call.startLng,
      p_distance_to_target: call.distanceToTarget,
    })
    if (isNetworkTimeout(error)) return 'timeout'
    if (error && !isPermanentReplayError(error)) return held('rpc', error)
    if (error) await quarantineAdd(call.id, localIdOf.get(call.id), error)
    else await deleteShotInsert(call.id)
  }
  logDiag('insert_replayed', { adds: plan.calls.length, rewound: plan.rewind.length })
  return 'ok'
}

// The latest score queued for the hole (null if none), and its round.
async function queuedScore(holeScoreId: string): Promise<{ score: number | null; roundId: string | null }> {
  let score: number | null = null
  let roundId: string | null = null
  for (const row of await listHoleScorePatches()) {
    if (row.hole_score_id !== holeScoreId) continue
    roundId = row.round_id
    try {
      const patch = JSON.parse(row.patch) as HoleScorePatch
      if (patch.score !== undefined) score = patch.score
    } catch {
      // corrupt patch: the drain logs it
    }
  }
  return { score, roundId }
}

// The drain's guard (drainHoleScorePatches): a finished round's scores are
// final, never written over by a queued one. Unknown (read failed) counts as
// finished: the drain sends the score later anyway.
async function roundCompleted(roundId: string | null): Promise<boolean> {
  if (!roundId) return true
  const { data, error } = await supabase.from('rounds').select('completed_at').eq('id', roundId).maybeSingle()
  return !!error || !data || data.completed_at != null
}

// insert_shot refusals no retry can fix: the shot it goes after isn't on the
// server (deleted elsewhere, or set apart on the phone) or isn't this user's.
// "not authenticated" is a session hiccup and stays transient.
function isPermanentReplayError(error: { code?: string; message?: string }): boolean {
  return isPermanentError(error) ||
    (error.code === 'P0001' && /shot not found|forbidden/.test(error.message ?? ''))
}

// An add that can never replay: set its shot apart (kept on the phone as a
// broken row, like any shot the server refuses), move the hole's later local
// shots back down, and let the hole's other shots and score sync. The score
// keeps the stroke the player counted.
async function quarantineAdd(id: string, localId: number | undefined, reason: unknown): Promise<void> {
  await shiftLocalShotsAfter(id, -1)
  if (localId != null) await markShotBroken(localId)
  await deleteShotInsert(id)
  logDiag('insert_quarantine', { localId: localId ?? null, msg: reason })
}

// Live-round hole_scores writes (#226). Runs inside the shot run's lock, so
// completeRound — which awaits syncPendingShots before reading — sees every
// patch that can land. A patch still queued once its round is completed is
// dropped, never sent: completeRound re-derived that round's totals/SG from
// the server state, and a mid-round score landing afterwards would overwrite
// the finalized hole with a stale value.
// A hole in `held` still has a queued add: its patch carries the score with
// that shot in, and insert_shot adds the stroke too, so it waits until the add
// has run (replayShotInserts).
async function drainHoleScorePatches(userId: string): Promise<void> {
  const rows = await listHoleScorePatches()
  if (rows.length === 0) return
  // Read after the patches: an add writes its insert before its score patch,
  // so a patch read here that carries an add's stroke always finds its insert.
  // Read before them, an add in between had its score+1 sent here and its
  // stroke added again by insert_shot.
  const held = new Set((await listShotInserts(userId)).map((i) => i.hole_score_id))
  const byHole = new Map<string, { roundId: string; patch: HoleScorePatch; through: number }>()
  for (const row of rows) {
    let patch: HoleScorePatch
    try {
      patch = JSON.parse(row.patch) as HoleScorePatch
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('[sync/hole-scores] corrupt patch local_id=%d msg=%s', row.local_id, (e as Error).message)
      patch = {}
    }
    const acc = byHole.get(row.hole_score_id)
    byHole.set(row.hole_score_id, {
      roundId: row.round_id,
      patch: { ...acc?.patch, ...patch },
      through: row.local_id,
    })
  }
  const roundIds = [...new Set([...byHole.values()].map((h) => h.roundId))]
  const { data: owned, error: ownedErr } = await supabase
    .from('rounds')
    .select('id, completed_at')
    .in('id', roundIds)
    .eq('user_id', userId)
  if (ownedErr) throw ownedErr
  const mine = new Set((owned ?? []).map((r) => r.id))
  const completed = new Set((owned ?? []).filter((r) => r.completed_at != null).map((r) => r.id))
  for (const [holeScoreId, { roundId, patch, through }] of byHole) {
    // Not this user's round (another account on a shared device, or a round
    // since deleted): keep the patch. Sending it would hit RLS and 0 rows,
    // which the branch below can't tell apart from "row gone" — dropping it
    // would lose that account's score.
    if (!mine.has(roundId) || held.has(holeScoreId)) continue
    if (completed.has(roundId) || Object.keys(patch).length === 0) {
      await deleteHoleScorePatches(holeScoreId, through)
      continue
    }
    const { data, error } = await supabase
      .from('hole_scores')
      .update(patch)
      .eq('id', holeScoreId)
      .select('id')
    if (isNetworkTimeout(error)) throw error // stalled: stop, don't wait 15 s per hole
    if (error && !isPermanentError(error)) continue // transient: next trigger retries
    // Code AND text: 23514 is every check violation (green_stimp's range too).
    const belowShots =
      error?.code === BELOW_SHOTS_ERROR_CODE && /logged shots/.test(error.message ?? '') && patch.score !== undefined
    if (belowShots) {
      // The server has more shot rows than this score (0065; a shot list
      // that was stale when the score was set). The patch was "saved" on the
      // phone, so tell the player rather than drop it unseen (#1894), and
      // still send the rest: finished_at is the resume point.
      logDiag('hole_score_refused', { holeScoreId, score: patch.score ?? null, msg: error?.message ?? null })
      Alert.alert(
        'Score not saved',
        "A hole's score was lower than the shots logged on it, so it wasn't saved. Check the round's scorecard.",
      )
      const { score: _refused, ...rest } = patch
      if (Object.keys(rest).length > 0) {
        const retry = await supabase.from('hole_scores').update(rest).eq('id', holeScoreId)
        if (isNetworkTimeout(retry.error)) throw retry.error
        // Transient: queue the rest without the score (a new row, past
        // `through`), so the next pass sends it without a second alert.
        if (retry.error && !isPermanentError(retry.error)) {
          await enqueueHoleScorePatch({ id: holeScoreId, round_id: roundId }, rest)
        }
      }
      await deleteHoleScorePatches(holeScoreId, through)
      continue
    }
    if (error || !data || data.length === 0) {
      // Deterministic rejection, or 0 rows = the row is gone (#710) — the
      // round is this user's, so it isn't RLS. Retrying can't succeed, so
      // drop rather than block the queue.
      // eslint-disable-next-line no-console
      console.warn('[sync/hole-scores] dropping patch for', holeScoreId, error?.code ?? '0 rows')
    }
    await deleteHoleScorePatches(holeScoreId, through)
  }
}

// Shot ends queued for shots the server already has (#1827). After the shot
// pass: a shot the review re-queued is held (listShotEnds) until its upload
// lands, so the end goes on top of it. Updated by id, so a queued add that
// renumbers the hole doesn't matter. 0 rows = the shot is gone (deleted
// elsewhere; the queue is per user, so not RLS): drop it.
async function drainShotEnds(userId: string): Promise<void> {
  for (const end of await listShotEnds(userId, true)) {
    const { data, error } = await supabase
      .from('shots')
      .update({ end_lat: end.end_lat, end_lng: end.end_lng })
      .eq('id', end.id)
      .select('id')
    if (isNetworkTimeout(error)) throw error
    if (error && !isPermanentError(error)) continue
    if (error || !data || data.length === 0) {
      // eslint-disable-next-line no-console
      console.warn('[sync/shot-ends] dropping end for', end.id, error?.code ?? '0 rows')
    }
    await deleteShotEnd(end)
  }
}

// Auto-trigger sync on network reconnect and app foreground. Failures
// previously stayed in the pending queue forever with no automatic
// retry — a player who finished a round on a flaky connection would
// see "synced" never tick up. Listeners are global singletons; the
// guard lives on globalThis (not module scope) so Metro Fast Refresh
// / bundle reload doesn't stack duplicate listeners. Mirrors the
// db.ts WAL-checkpoint pattern.
declare global {
  // eslint-disable-next-line no-var
  var __ogaSyncInstalled: boolean | undefined
}

function fireAndForget() {
  syncPendingShots().catch((err) => {
    // eslint-disable-next-line no-console
    console.warn('[sync] background trigger failed:', err)
  })
}

export function installAutoSync(): void {
  if (globalThis.__ogaSyncInstalled) return
  globalThis.__ogaSyncInstalled = true

  NetInfo.addEventListener((state) => {
    if (state.isConnected && state.isInternetReachable) {
      fireAndForget()
    }
  })

  AppState.addEventListener('change', (next) => {
    if (next === 'active') {
      fireAndForget()
    }
  })
}

installAutoSync()

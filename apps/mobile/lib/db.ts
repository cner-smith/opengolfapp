import { AppState, type AppStateStatus } from 'react-native'
import { uuid } from 'expo-modules-core'
import * as SQLite from 'expo-sqlite'
import { isPuttShot, nextShotNumber } from '@oga/core'
import type { Database } from '@oga/supabase'

export type ShotPayload = Database['public']['Tables']['shots']['Insert']

export interface PendingShot {
  local_id: number
  remote_id: string | null
  // 'broken' = quarantined so sync stops retrying it forever: either
  // JSON.parse(payload) failed (#292) or the server deterministically
  // rejects the row — constraint/data-class errors that no retry can
  // fix (#652). All reads filter `WHERE status = 'pending'` so broken
  // rows become invisible to consumers. There's intentionally no CHECK
  // constraint on this column — CREATE TABLE IF NOT EXISTS skips on
  // existing installs, so a CHECK can't be retro-applied. The
  // TypeScript union is the gate.
  status: 'pending' | 'synced' | 'broken'
  payload: string
  created_at: number
}

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null

function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('oga.db')
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS pending_shots (
          local_id INTEGER PRIMARY KEY AUTOINCREMENT,
          remote_id TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          payload TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
      `)
      // Purge rows that finished syncing in a previous session — nothing
      // ever deleted them, so the table grew unbounded (#652). Synced rows
      // are only read back within a session (setPendingShotEnd patches a
      // just-synced shot's end coords via remote_id), and that path keys
      // off an in-memory ref that doesn't survive a restart, so rows from
      // prior sessions are pure dead weight. 'broken' rows are kept as
      // diagnostic evidence; they're rare by construction.
      await db.runAsync(`DELETE FROM pending_shots WHERE status = 'synced'`)
      // hole_scores writes made during a live round (#226). An append-only log
      // rather than one merged row per hole: the drain merges a hole's rows in
      // local_id order and deletes only up to the highest id it sent, so a
      // write enqueued while a drain is in flight survives for the next pass.
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS pending_hole_score_patches (
          local_id INTEGER PRIMARY KEY AUTOINCREMENT,
          hole_score_id TEXT NOT NULL,
          round_id TEXT NOT NULL,
          patch TEXT NOT NULL
        );
      `)
      // "Add a shot" made on the phone (offline or not) that the server's
      // insert_shot hasn't run for yet. The added shot itself is an ordinary
      // pending_shots row (payload.id = client_id); this row says it goes
      // after after_id. While a hole has one, sync holds that hole's shots and
      // hole-score patches and replays it through the RPC (sync.ts
      // replayShotInserts). Deleted once the RPC ran.
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS pending_shot_inserts (
          client_id TEXT PRIMARY KEY,
          after_id TEXT NOT NULL,
          hole_score_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
      `)
      // Where a shot finished, for a shot whose local row is gone or already
      // synced (#1827): the next Mark came with no signal, so the server row
      // can't be written yet. One row per shot, the latest end wins.
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS pending_shot_ends (
          shot_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          end_lat REAL NOT NULL,
          end_lng REAL NOT NULL
        );
      `)
      // On-device diagnostic log (#1105), exported from Profile.
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS diag_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          at INTEGER NOT NULL,
          event TEXT NOT NULL,
          data TEXT
        );
      `)
      return db
    })()
    // First open per process = an app (re)start. Logged after init, never in
    // it: a failed diagnostic write must not poison the shot queue's promise.
    logDiag('app_start')
  }
  return dbPromise
}

// The shot number is settled here, against the hole's shots stored on the phone:
// a number the screen worked out before they loaded would be a duplicate, which
// the server refuses for good (#1812). Returns the number it was stored with, and
// the OB shots and putts already stored, for a score the screen can't count yet.
export async function insertPendingShot(
  payload: ShotPayload,
): Promise<{ localId: number; shotNumber: number; stored: { obs: number; putts: number } }> {
  const db = await getDb()
  const rows = await db.getAllAsync<{ n: number; ob: number | null; lie: string | null }>(
    `SELECT json_extract(payload, '$.shot_number') AS n,
            json_extract(payload, '$.ob') AS ob,
            json_extract(payload, '$.lie_type') AS lie
     FROM pending_shots
     WHERE status IN ('pending', 'synced')
       AND json_extract(payload, '$.hole_score_id') = ?
       AND json_extract(payload, '$.shot_number') IS NOT NULL`,
    payload.hole_score_id,
  )
  const shotNumber = nextShotNumber(payload.shot_number, rows.map((r) => r.n))
  // Client-generated PK (#652). The shots table defaults to
  // gen_random_uuid(), but a server-assigned id means a retried insert
  // whose first attempt committed with a lost response creates a
  // duplicate shot. Baking the id in at creation makes every sync
  // attempt for this row idempotent — and keeps it stable through
  // setPendingShotEnd's payload rewrites.
  const row: ShotPayload = { ...payload, id: payload.id ?? uuid.v4(), shot_number: shotNumber }
  const result = await db.runAsync(
    `INSERT INTO pending_shots (status, payload, created_at) VALUES ('pending', ?, ?)`,
    JSON.stringify(row),
    Date.now(),
  )
  const stored = { obs: rows.filter((r) => r.ob).length, putts: rows.filter((r) => isPuttShot(r.lie)).length }
  return { localId: result.lastInsertRowId, shotNumber, stored }
}

// Scoped to one account: the queue is device-wide, and on a shared device
// another account's leftover rows fail RLS (42501, treated as transient) on
// every pass — sent in the same chunk, they'd block this user's shots forever.
// They stay queued until their owner signs back in.
// A hole with a queued add is left out: its rows carry the phone's numbers,
// which only match the server once insert_shot has run (sync.ts).
export async function listPendingShots(userId: string): Promise<PendingShot[]> {
  const db = await getDb()
  return db.getAllAsync<PendingShot>(
    `SELECT * FROM pending_shots
     WHERE status = 'pending'
       AND json_extract(payload, '$.user_id') = ?
       AND json_extract(payload, '$.hole_score_id') NOT IN (SELECT hole_score_id FROM pending_shot_inserts)
     ORDER BY created_at ASC`,
    userId,
  )
}

// Only if the row still holds the payload that was sent: an edit made while
// the upload was in flight (the review's unhole, a move, an add renumbering
// the hole) rewrote it, and marking that synced would leave the edit unsent.
// It stays pending and the next pass sends it.
export async function markShotSynced(localId: number, remoteId: string, sentPayload: string): Promise<void> {
  const db = await getDb()
  await db.runAsync(
    `UPDATE pending_shots SET status = 'synced', remote_id = ? WHERE local_id = ? AND payload = ?`,
    remoteId,
    localId,
    sentPayload,
  )
}

// Quarantine a poisoned pending row so sync stops retrying it forever.
// Set when JSON.parse(row.payload) throws (#292) or when the server
// permanently rejects the row — constraint/data-class errors a retry
// can never fix (#652). The `WHERE status = 'pending'` filter on every
// read keeps broken rows out of subsequent passes. Internally
// try/catch'd so callers (which are already inside a failure path)
// can't have the real failure masked by a downstream marker-write
// failure — the original error log is what actually surfaces what went
// wrong.
export async function markShotBroken(localId: number): Promise<void> {
  try {
    const db = await getDb()
    await db.runAsync(
      `UPDATE pending_shots SET status = 'broken' WHERE local_id = ?`,
      localId,
    )
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[db/markShotBroken]', e)
  }
}

// Rewrites a pending row's payload in place. Sync uses this to persist a
// backfilled client id onto rows queued before insertPendingShot started
// generating ids (#652) — without the write-back, each sync pass would
// mint a fresh id and defeat the idempotency it exists to provide.
export async function updatePendingShotPayload(
  localId: number,
  payload: string,
): Promise<void> {
  const db = await getDb()
  await db.runAsync(
    `UPDATE pending_shots SET payload = ? WHERE local_id = ?`,
    payload,
    localId,
  )
}

// Same per-account scope as listPendingShots, so another account's rows
// (which this user's sync never sends) can't hold "unsynced" above zero.
export async function pendingCount(userId: string): Promise<number> {
  const db = await getDb()
  const row = await db.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) as count FROM pending_shots
     WHERE status = 'pending'
       AND json_extract(payload, '$.user_id') = ?`,
    userId,
  )
  return row?.count ?? 0
}

/**
 * Fills in `end_lat`/`end_lng` on a previously-saved shot. Used when
 * the player marks the ball for shot N+1 — that position is the
 * landing of shot N. Returns the row's sync state so the caller can
 * also patch the remote row when it has already been synced.
 */
export async function setPendingShotEnd(
  localId: number,
  lat: number,
  lng: number,
): Promise<{ status: 'pending' | 'synced'; remote_id: string | null } | null> {
  const db = await getDb()
  const row = await db.getFirstAsync<PendingShot>(
    `SELECT * FROM pending_shots WHERE local_id = ?`,
    localId,
  )
  if (!row) return null
  // Quarantined rows (set by an earlier parse-fail in this fn or by
  // sync.ts) carry corrupt data; caller has nothing meaningful to do
  // with them. Treat as "not found".
  if (row.status === 'broken') return null
  if (row.status === 'pending') {
    let payload: ShotPayload
    try {
      payload = JSON.parse(row.payload)
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error(
        '[db/payload-corrupt] local_id=%d msg=%s',
        localId,
        (e as Error).message,
      )
      await markShotBroken(localId)
      return null
    }
    payload.end_lat = lat
    payload.end_lng = lng
    // Still pending: a sync that marked it synced since the read above sent
    // the old payload, so the caller must patch the server row instead.
    const r = await db.runAsync(
      `UPDATE pending_shots SET payload = ? WHERE local_id = ? AND status = 'pending'`,
      JSON.stringify(payload),
      localId,
    )
    if (r.changes === 0) {
      const now = await db.getFirstAsync<PendingShot>(`SELECT * FROM pending_shots WHERE local_id = ?`, localId)
      return now?.status === 'synced' ? { status: 'synced', remote_id: now.remote_id } : null
    }
  }
  return { status: row.status, remote_id: row.remote_id }
}

// Where a shot finished, on its local row by client id (#1811): the shot a
// resumed hole ends, which the in-memory local id didn't survive an app kill
// to find. 'queued': the row is still pending, so the sync carries the end (a
// drain that sent the old payload leaves it pending: markShotSynced matches the
// payload it sent). 'synced' or 'none' (synced in an earlier session and
// purged): the server row needs the write too.
export async function setLocalShotEnd(
  clientId: string,
  lat: number,
  lng: number,
): Promise<'queued' | 'synced' | 'none'> {
  await mirrorLocalShot(clientId, { end_lat: lat, end_lng: lng })
  const db = await getDb()
  const row = await db.getFirstAsync<{ status: PendingShot['status'] }>(
    `SELECT status FROM pending_shots
     WHERE json_extract(payload, '$.id') = ?
       AND status IN ('pending', 'synced')`,
    clientId,
  )
  if (!row) return 'none'
  return row.status === 'pending' ? 'queued' : 'synced'
}

/**
 * Rewrites BOTH out-of-bounds representations on a locally-queued shot —
 * pending OR already synced — keyed on the client-generated payload id.
 *
 * The live OB chip (#839) writes the server row directly, but that write is
 * not the last word: `saveHoleSummary` pairs each reviewed row back to its
 * LOCAL payload first (`allShotsForHoleScore`, which includes synced rows)
 * and only falls back to the remote row. A server-only write would therefore
 * be overwritten by the stale local `ob: false` at the very next end-of-hole
 * save.
 */
export async function setPendingShotOb(
  clientId: string,
  ob: boolean,
): Promise<void> {
  // Clearing restores shot_result to null rather than to whatever ball-flight
  // result was there before — SHOT_RESULTS is single-select, so 'ob' had
  // already replaced any prior value and there is nothing to restore it from.
  await mirrorLocalShot(clientId, { ob, shot_result: ob ? 'ob' : null })
}

// Copies a write the server already took onto the shot's local row (pending
// or synced), so a later re-queue of the full payload (the review's save, an
// unhole) can't send the old values back. Status is left alone: the server
// has the values, so there is nothing to re-sync — flipping back to 'pending'
// would queue a pointless re-upsert. Fields are merged in, never the payload
// cut down: the upload's upsert writes a missing column as null.
export async function mirrorLocalShot(
  clientId: string,
  fields: Partial<ShotPayload>,
): Promise<void> {
  const db = await getDb()
  const row = await db.getFirstAsync<{ local_id: number; payload: string }>(
    `SELECT local_id, payload FROM pending_shots
     WHERE json_extract(payload, '$.id') = ?
       AND status IN ('pending', 'synced')`,
    clientId,
  )
  if (!row) return
  let payload: ShotPayload
  try {
    payload = JSON.parse(row.payload) as ShotPayload
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(
      '[db/payload-corrupt] local_id=%d msg=%s',
      row.local_id,
      (e as Error).message,
    )
    await markShotBroken(row.local_id)
    return
  }
  await db.runAsync(
    `UPDATE pending_shots SET payload = ? WHERE local_id = ?`,
    JSON.stringify({ ...payload, ...fields }),
    row.local_id,
  )
}

// Flush WAL frames to the main DB file when the app moves to the
// background. expo-sqlite 14 keeps writes in -wal until checkpointed,
// and a long-running session can grow the WAL file unbounded — frames
// are also at risk if the OS kills the process before the next implicit
// checkpoint. PASSIVE skips when readers hold the lock so a backgrounded
// app can't stall a foregrounded one.
//
// globalThis guard so Metro Fast Refresh / bundle reload doesn't stack
// duplicate listeners across the dev session. Module-scoped flags reset
// on bundle eval; globalThis survives.
declare global {
  // eslint-disable-next-line no-var
  var __ogaWalCheckpointInstalled: boolean | undefined
}
if (!globalThis.__ogaWalCheckpointInstalled) {
  globalThis.__ogaWalCheckpointInstalled = true
  AppState.addEventListener('change', (nextState: AppStateStatus) => {
    if (nextState !== 'background' && nextState !== 'inactive') return
    void (async () => {
      try {
        const db = await getDb()
        await db.execAsync('PRAGMA wal_checkpoint(PASSIVE);')
      } catch (e) {
        // PASSIVE returns SQLITE_LOCKED if another statement on the
        // connection is mid-execution at the moment AppState fires.
        // Expected and recoverable — the next AppState transition or
        // the implicit auto-checkpoint will flush. Don't log the noise.
        if ((e as Error)?.message?.includes('locked')) return
        // eslint-disable-next-line no-console
        console.error('[db/wal_checkpoint]', e)
      }
    })()
  })
}

// A hole's pending AND already-synced rows (synced rows stay in the table this
// session; purge only runs at the next getDb() init). The end-of-hole review
// pairs each reviewed row back to the shot placed live by its client id, and
// by then most have synced; the hole refetch needs a shot that synced after
// the server's read (#1113). 'broken' rows stay excluded — they carry corrupt
// data with nothing to attach to.
export async function allShotsForHoleScore(holeScoreId: string): Promise<PendingShot[]> {
  const db = await getDb()
  return db.getAllAsync<PendingShot>(
    `SELECT * FROM pending_shots
     WHERE status IN ('pending', 'synced')
       AND json_extract(payload, '$.hole_score_id') = ?
     ORDER BY created_at ASC`,
    holeScoreId,
  )
}

// Drop a not-yet-synced local shot by its client id. Used by the online
// delete path for a shot that never reached the server (the synced case goes
// through the delete_shot RPC + refetch instead). This is the simple,
// non-tombstone local removal — offline delete of a SYNCED shot is Phase 1.5.
// A queued add goes with its insert. The shots after it move back down, a
// queued add or not: the server never had it, and the shots after it are
// queued too (the plain pass uploads in order; delete_shot found none of
// them, as on a hole held by a queued add), so they'd leave a gap.
export async function deletePendingShotById(clientId: string): Promise<void> {
  const db = await getDb()
  await shiftLocalShotsAfter(clientId, -1)
  await db.runAsync(`DELETE FROM pending_shot_inserts WHERE client_id = ?`, clientId)
  await db.runAsync(
    `delete from pending_shots where json_extract(payload, '$.id') = ?`,
    [clientId],
  )
}

// Mirror a server renumber onto the local copies (synced rows live on until the
// next launch): delete_shot moves the hole's later shots down one, insert_shot
// up one. Anything that later pairs local rows by shot_number would otherwise
// attach a row to the wrong shot and collide on unique(hole_score_id,
// shot_number). No-op when the shot has no local row (purged last session).
export async function shiftLocalShotsAfter(clientId: string, by: 1 | -1): Promise<void> {
  const db = await getDb()
  const row = await db.getFirstAsync<{ hs: string | null; num: number | null }>(
    `SELECT json_extract(payload, '$.hole_score_id') AS hs,
            json_extract(payload, '$.shot_number') AS num
     FROM pending_shots WHERE json_extract(payload, '$.id') = ?`,
    clientId,
  )
  if (!row?.hs || row.num == null) return
  await db.runAsync(
    `UPDATE pending_shots
     SET payload = json_set(payload, '$.shot_number', json_extract(payload, '$.shot_number') + ?)
     WHERE json_extract(payload, '$.hole_score_id') = ?
       AND json_extract(payload, '$.shot_number') > ?`,
    by,
    row.hs,
    row.num,
  )
}

// Mirror a successful delete_shot RPC locally: the deleted row goes, later shots move down.
export async function removeLocalShotAndRenumber(clientId: string): Promise<void> {
  await shiftLocalShotsAfter(clientId, -1)
  const db = await getDb()
  await db.runAsync(`DELETE FROM pending_shots WHERE json_extract(payload, '$.id') = ?`, clientId)
}

// Attach end-of-hole metadata to a shot the player logged live. Keyed on the
// client-generated payload.id: an existing local row (pending OR synced) is
// rewritten in place and flipped back to 'pending' so the next sync re-upserts
// it (idempotent on id — the server row updates, never duplicates, #652); a
// shot whose local row was purged after an earlier session's sync is
// re-inserted carrying the same id, which likewise updates the server row on
// sync. This is the mobile equivalent of the web review sheet's replace-all
// save, minus the delete — a delete-then-reinsert would strand duplicate
// server rows whenever the save happens offline (there's no delete queue).
export async function upsertReviewedShot(payload: ShotPayload): Promise<void> {
  const db = await getDb()
  const withId: ShotPayload = payload.id ? payload : { ...payload, id: uuid.v4() }
  // Exclude 'broken' rows: a quarantined shot's id must not be reactivated
  // into 'pending' here (it would just re-poison on the next sync). Matching
  // only pending/synced means a poisoned id falls through to a fresh insert.
  const existing = await db.getFirstAsync<{ local_id: number }>(
    `SELECT local_id FROM pending_shots
     WHERE json_extract(payload, '$.id') = ?
       AND status IN ('pending', 'synced')`,
    withId.id!,
  )
  if (existing) {
    await db.runAsync(
      `UPDATE pending_shots SET payload = ?, status = 'pending' WHERE local_id = ?`,
      JSON.stringify(withId),
      existing.local_id,
    )
  } else {
    await db.runAsync(
      `INSERT INTO pending_shots (status, payload, created_at) VALUES ('pending', ?, ?)`,
      JSON.stringify(withId),
      Date.now(),
    )
  }
}

// "Add a shot" saved on the phone first (2026-11-28), so it works without
// signal. One transaction, so an app kill leaves all of it or none: the hole's
// shots from the new number up move up one (pending and synced copies, as
// insert_shot will on the server), the added shot is queued, and so is its
// insert. `payload.shot_number` is its number on the phone.
export async function queueInsertedShot(payload: ShotPayload & { id: string }, afterId: string): Promise<number> {
  const db = await getDb()
  let localId = 0
  // Not the exclusive form: its own connection makes any other write meanwhile
  // (a sync marking a row synced, a diag line) fail with "database is locked".
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `UPDATE pending_shots
       SET payload = json_set(payload, '$.shot_number', json_extract(payload, '$.shot_number') + 1)
       WHERE json_extract(payload, '$.hole_score_id') = ?
         AND json_extract(payload, '$.shot_number') >= ?
         AND status IN ('pending', 'synced')`,
      payload.hole_score_id,
      payload.shot_number,
    )
    const r = await db.runAsync(
      `INSERT INTO pending_shots (status, payload, created_at) VALUES ('pending', ?, ?)`,
      JSON.stringify(payload),
      Date.now(),
    )
    localId = r.lastInsertRowId
    await db.runAsync(
      `INSERT INTO pending_shot_inserts (client_id, after_id, hole_score_id, user_id, created_at) VALUES (?, ?, ?, ?, ?)`,
      payload.id,
      afterId,
      payload.hole_score_id,
      payload.user_id,
      Date.now(),
    )
  })
  return localId
}

export interface PendingShotInsert {
  client_id: string
  after_id: string
  hole_score_id: string
}

// Oldest first: the order they were made in is the order they replay in.
export async function listShotInserts(userId: string): Promise<PendingShotInsert[]> {
  const db = await getDb()
  return db.getAllAsync<PendingShotInsert>(
    `SELECT client_id, after_id, hole_score_id FROM pending_shot_inserts WHERE user_id = ? ORDER BY rowid ASC`,
    userId,
  )
}

export async function shotInsertsForHoleScore(holeScoreId: string): Promise<PendingShotInsert[]> {
  const db = await getDb()
  return db.getAllAsync<PendingShotInsert>(
    `SELECT client_id, after_id, hole_score_id FROM pending_shot_inserts WHERE hole_score_id = ? ORDER BY rowid ASC`,
    holeScoreId,
  )
}

// A shot's local payload (pending or synced) by its client id, else null.
export async function localPayloadById(clientId: string): Promise<ShotPayload | null> {
  const db = await getDb()
  const row = await db.getFirstAsync<{ payload: string }>(
    `SELECT payload FROM pending_shots
     WHERE json_extract(payload, '$.id') = ?
       AND status IN ('pending', 'synced')`,
    clientId,
  )
  if (!row) return null
  try {
    return JSON.parse(row.payload) as ShotPayload
  } catch {
    return null
  }
}

// The payload of a shot added on the phone whose insert hasn't run yet, else null.
export async function queuedAddPayload(clientId: string): Promise<ShotPayload | null> {
  const db = await getDb()
  const queued = await db.getFirstAsync(`SELECT 1 FROM pending_shot_inserts WHERE client_id = ?`, clientId)
  return queued ? localPayloadById(clientId) : null
}

export async function deleteShotInsert(clientId: string): Promise<void> {
  const db = await getDb()
  await db.runAsync(`DELETE FROM pending_shot_inserts WHERE client_id = ?`, clientId)
}

export type HoleScorePatch = Database['public']['Tables']['hole_scores']['Update']

export interface PendingHoleScorePatch {
  local_id: number
  hole_score_id: string
  round_id: string
  patch: string
}

// Every value is absolute (score is written, never incremented), so the drain
// can merge a hole's queued patches last-write-wins.
export async function enqueueHoleScorePatch(
  holeScore: { id: string; round_id: string },
  patch: HoleScorePatch,
): Promise<void> {
  const db = await getDb()
  await db.runAsync(
    `INSERT INTO pending_hole_score_patches (hole_score_id, round_id, patch) VALUES (?, ?, ?)`,
    holeScore.id,
    holeScore.round_id,
    JSON.stringify(patch),
  )
}

export async function listHoleScorePatches(): Promise<PendingHoleScorePatch[]> {
  const db = await getDb()
  return db.getAllAsync<PendingHoleScorePatch>(
    `SELECT * FROM pending_hole_score_patches ORDER BY local_id ASC`,
  )
}

export async function deleteHoleScorePatches(
  holeScoreId: string,
  throughLocalId: number,
): Promise<void> {
  const db = await getDb()
  await db.runAsync(
    `DELETE FROM pending_hole_score_patches WHERE hole_score_id = ? AND local_id <= ?`,
    holeScoreId,
    throughLocalId,
  )
}

export interface QueuedShotEnd {
  id: string
  end_lat: number
  end_lng: number
}

export async function queueShotEnd(shotId: string, userId: string, lat: number, lng: number): Promise<void> {
  const db = await getDb()
  await db.runAsync(
    `INSERT OR REPLACE INTO pending_shot_ends (shot_id, user_id, end_lat, end_lng) VALUES (?, ?, ?, ?)`,
    shotId,
    userId,
    lat,
    lng,
  )
}

// `sendable`: leaves out a shot whose local row is pending again (the review's
// save re-queued it). Its upload, which sends the whole row, goes first.
export async function listShotEnds(userId: string, sendable = false): Promise<QueuedShotEnd[]> {
  const db = await getDb()
  return db.getAllAsync<QueuedShotEnd>(
    `SELECT shot_id AS id, end_lat, end_lng FROM pending_shot_ends
     WHERE user_id = ?
       AND (? = 0 OR shot_id NOT IN (
         SELECT json_extract(payload, '$.id') FROM pending_shots
         WHERE status = 'pending' AND json_extract(payload, '$.id') IS NOT NULL))`,
    userId,
    sendable ? 1 : 0,
  )
}

// Only the end that was sent: a newer one queued while it was in flight stays.
export async function deleteShotEnd(end: QueuedShotEnd): Promise<void> {
  const db = await getDb()
  await db.runAsync(
    `DELETE FROM pending_shot_ends WHERE shot_id = ? AND end_lat = ? AND end_lng = ?`,
    end.id,
    end.end_lat,
    end.end_lng,
  )
}

// Keeps roughly the last couple of rounds of events (GPS fixes dominate).
const DIAG_MAX_ROWS = 20000

// Fire-and-forget: a diagnostic write must never fail or slow the action it
// records. `data` holds small numbers / ids only — no tokens, email, or
// coordinates the round doesn't already store. A `msg` field is logged as an
// error's message only, capped at 120 characters.
export function logDiag(event: string, data?: Record<string, unknown>): void {
  void (async () => {
    const db = await getDb()
    const r = await db.runAsync(
      `INSERT INTO diag_log (at, event, data) VALUES (?, ?, ?)`,
      Date.now(),
      event,
      data
        ? JSON.stringify(data, (k, v) =>
            // Message only: a PostgREST error's other fields can carry row data.
            k === 'msg' ? String((v as { message?: unknown } | null)?.message ?? v).slice(0, 120) : v,
          )
        : null,
    )
    if (r.lastInsertRowId % 500 === 0) {
      await db.runAsync(`DELETE FROM diag_log WHERE id <= ?`, r.lastInsertRowId - DIAG_MAX_ROWS)
    }
  })().catch(() => {})
}

export async function readDiagLog(): Promise<string> {
  const db = await getDb()
  const rows = await db.getAllAsync<{ at: number; event: string; data: string | null }>(
    `SELECT at, event, data FROM diag_log ORDER BY id ASC`,
  )
  return rows
    .map((r) => `${new Date(r.at).toISOString()} ${r.event}${r.data ? ` ${r.data}` : ''}`)
    .join('\n')
}

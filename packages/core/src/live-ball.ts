// The live round's ball: where "Mark my ball" puts the next shot's start.
// One reducer owns the rule so every path (GPS, drag, OB, save, hole change)
// answers the same question the same way (#1107).
import type { GeoPoint } from './shot-dispersion-geo'
import { isPuttShot, type CapturedShot } from './round'
import { haversineYards } from './units'

type LatLng = GeoPoint

/** gps: the ball follows GPS. hand: the player placed it. replay: the OB shot's start. */
export type BallSource = 'gps' | 'hand' | 'replay'

export interface LiveBallState {
  ball: LatLng | null
  source: BallSource
  /** Latest fresh GPS fix, kept so GPS can take the ball back. */
  gps: LatLng | null
  /** The start of the last shot saved on this hole. */
  savedStart: LatLng | null
}

export type LiveBallEvent =
  | { type: 'fix'; lat: number; lng: number }
  /** The player dragged or tapped the ball: it holds there until the shot is saved. */
  | { type: 'placed'; at: LatLng }
  /** Mark pins the start for the aim / putting step; it doesn't change where the ball comes from. */
  | { type: 'marked'; at: LatLng }
  | { type: 'shotSaved'; start: LatLng }
  | { type: 'obSet'; start: LatLng }
  | { type: 'obUndone' }
  /** "Put the ball on my GPS spot": `at` is where the player's GPS dot is. */
  | { type: 'recenter'; at: LatLng }
  | { type: 'holeChanged' }
  /** Shot 1's starting spot before any fix arrives. */
  | { type: 'teeDefault'; tee: LatLng }

export const initialLiveBall: LiveBallState = { ball: null, source: 'gps', gps: null, savedStart: null }

export function liveBall(state: LiveBallState, event: LiveBallEvent): LiveBallState {
  switch (event.type) {
    case 'fix': {
      // The ball is the raw fix, not a smoothed one: it shows where Mark will save.
      const gps = { lat: event.lat, lng: event.lng }
      return { ...state, gps, ball: state.source === 'gps' ? gps : state.ball }
    }
    case 'placed':
      return { ...state, ball: event.at, source: 'hand' }
    case 'marked':
      return { ...state, ball: event.at }
    case 'shotSaved':
      return { ...followGps(state), savedStart: event.start }
    case 'obSet':
      // Stroke and distance: the replay is played from where the OB shot was.
      return { ...state, ball: event.start, source: 'replay' }
    case 'obUndone':
      return followGps(state)
    case 'recenter':
      return followGps({ ...state, gps: event.at })
    case 'holeChanged':
      return initialLiveBall
    case 'teeDefault':
      return state.ball ? state : { ...state, ball: event.tee }
  }
}

// The app's GPS filter (setMinDisplacement(1), useHoleState): a smaller move never arrives.
const MOVED_YD = 1.094 // 1 m

function followGps(state: LiveBallState): LiveBallState {
  return { ...state, source: 'gps', ball: state.gps ?? state.ball }
}

/** After a save, GPS still reads the saved start (or nothing): it restarts
 *  after each save and re-sends the spot the player stands on (#1108). */
export function awaitingNewSpot(state: LiveBallState): boolean {
  const { source, savedStart: s, gps } = state
  if (source !== 'gps' || !s) return false
  return !gps || haversineYards(s.lat, s.lng, gps.lat, gps.lng) < MOVED_YD
}

/** Where "Mark my ball" puts the shot's start: a held spot as placed, otherwise
 *  the latest GPS fix; none while awaiting a new spot after a save. */
export function markSpot(state: LiveBallState): LatLng | null {
  if (state.source !== 'gps') return state.ball
  return awaitingNewSpot(state) ? null : (state.gps ?? state.ball)
}

/** Within this of the pin a Mark is a putt (30 yd, the SG around-green line). */
export const PUTTING_RADIUS_YARDS = 30

/** Near the pin GPS is off by the whole putt, so the player taps the ball instead
 *  (owner, 2026-11-28): the ball follows GPS within the putting radius, on any shot
 *  but the hole's first. */
export function tapToMarkNearPin({ shotsThisHole, ballSource, ball, pin }: {
  shotsThisHole: number
  ballSource: BallSource
  ball: LatLng | null
  pin: LatLng | null
}): boolean {
  return shotsThisHole > 0 && ballSource === 'gps' && ball != null && pin != null &&
    haversineYards(ball.lat, ball.lng, pin.lat, pin.lng) <= PUTTING_RADIUS_YARDS
}

// ---------------------------------------------------------------------------
// The live hole's shots: the server's rows and the phone's queue as one list.

/** A `shots` row as the live hole screen reads it (from the server or the offline cache). */
export interface LiveShotRow {
  id: string
  club: string | null
  lie_type: string | null
  start_lat: number | null
  start_lng: number | null
  ob: boolean | null
  putt_result: string | null
  /** Its stored number. Optional: a row without one is numbered by its place. */
  shot_number?: number | null
  /** Optional: offline caches written before it was read lack it. */
  putt_distance_ft?: number | null
  /** Optional: offline caches written before #1483 lack them. */
  aim_lat?: number | null
  aim_lng?: number | null
}

/** A shot on the live hole: where it was played from and what the round stored for it. */
export interface LiveHoleShot {
  id: string
  /** Its number on the phone, as stored (insert_shot numbers an added shot off it):
   *  a queued row's own, a server row's plus the queued adds ahead of it. */
  number: number
  start: LatLng
  ob: boolean
  /** What the round stored for it, its saved putt length included (the map's readout and the review show it first). */
  captured: CapturedShot
  /** The aim saved for it (only a touched or confirmed aim is saved). */
  aim: LatLng | null
}

export interface LiveHoleShots {
  /** Shots with a start and an id: server rows (in shot_number order), then queued ones
   *  (in queue order), each added shot moved to right after the shot it was added after. The map, the stepper, the OB key and the review all index this
   *  one list, so a shot's start, id and OB flag can't drift apart (#839). */
  shots: LiveHoleShot[]
  /** Every stored row, with a start or not: the next shot is numbered `count + 1`. */
  count: number
  putts: number
  /** The hole's latest row (the last queued one, else the last server one) is a made putt. */
  lastHoled: boolean
  /** The hole's latest row was played from the green. */
  lastPutt: boolean
}

/** A shot added after another one that the server's insert_shot hasn't run for yet. */
export interface QueuedInsert {
  /** The added shot's id (its queued payload's id). */
  id: string
  /** The shot it was added after. */
  after: string
}

/**
 * One list of the hole's shots, built from the server rows loaded for a hole score and
 * the phone's queued payloads (JSON, already without the ones the server returned).
 * Only rows of `holeScoreId` count: on a hole switch the screen renders the new hole
 * once before the old hole's shots are cleared, and they must not show under it.
 * `inserts` (oldest first) moves each added shot to right after the shot it was added
 * after, as insert_shot will put it on the server.
 */
export function liveHoleShots(
  holeScoreId: string | null,
  remote: { holeScoreId: string; rows: readonly LiveShotRow[] } | null,
  queued: readonly string[],
  inserts: readonly QueuedInsert[] = [],
): LiveHoleShots {
  const rows: LiveShotRow[] = remote?.holeScoreId === holeScoreId ? [...remote.rows] : []
  const remoteCount = rows.length
  for (const raw of queued) {
    const p = parseQueued(raw)
    if (p?.hole_score_id !== holeScoreId) continue
    rows.push({
      id: p.id ?? '',
      club: p.club ?? null,
      lie_type: p.lie_type ?? null,
      start_lat: p.start_lat ?? null,
      start_lng: p.start_lng ?? null,
      ob: p.ob ?? null,
      putt_result: p.putt_result ?? null,
      shot_number: p.shot_number ?? null,
      putt_distance_ft: p.putt_distance_ft ?? null,
      aim_lat: p.aim_lat ?? null,
      aim_lng: p.aim_lng ?? null,
    })
  }
  const fromServer = new Set(rows.slice(0, remoteCount))
  for (const ins of inserts) {
    const at = rows.findIndex((r) => r.id === ins.id)
    const after = rows.findIndex((r) => r.id === ins.after)
    if (at < 0 || after < 0) continue
    const [moved] = rows.splice(at, 1)
    rows.splice(after < at ? after + 1 : after, 0, moved!)
  }
  // A server row's number is the server's, which an add not yet replayed hasn't moved
  // up: the phone's is one more per such add ahead of it.
  const addIds = new Set(inserts.map((i) => i.id))
  let addsAhead = 0
  const numbers = rows.map((r, i) => {
    const server = fromServer.has(r)
    const n = r.shot_number == null ? i + 1 : server ? r.shot_number + addsAhead : r.shot_number
    if (!server && addIds.has(r.id)) addsAhead += 1
    return n
  })
  const shots = rows.flatMap((r, i): LiveHoleShot[] =>
    r.id && r.start_lat != null && r.start_lng != null
      ? [{
          id: r.id,
          number: numbers[i]!,
          start: { lat: r.start_lat, lng: r.start_lng },
          ob: r.ob === true,
          captured: {
            club: r.club,
            lie_type: r.lie_type,
            putt_result: r.putt_result,
            putt_distance_ft: r.putt_distance_ft ?? null,
          },
          aim: r.aim_lat != null && r.aim_lng != null ? { lat: r.aim_lat, lng: r.aim_lng } : null,
        }]
      : [],
  )
  const last = rows[rows.length - 1]
  return {
    shots,
    count: rows.length,
    putts: rows.filter((r) => isPuttShot(r.lie_type)).length,
    lastHoled: last?.putt_result === 'made',
    lastPutt: !!last && isPuttShot(last.lie_type),
  }
}

/**
 * A still-queued local edit of a shot the server already has (the review's Made → Missed,
 * an unhole) is newer than the server row: its putt result wins. `localPending` are the
 * hole's queued payloads (parsed). Only putt_result: the one field edited on the phone
 * while the server row stands; widen if another local-only edit appears.
 */
export function overlayLocalEdits<T extends { id: string; putt_result: string | null }>(
  remote: readonly T[],
  localPending: ReadonlyArray<{ id?: string | null; putt_result?: string | null }>,
): T[] {
  const edited = new Map(localPending.flatMap((p) => (p.id ? [[p.id, p] as const] : [])))
  return remote.map((s) => {
    const q = edited.get(s.id)
    return q ? { ...s, putt_result: q.putt_result ?? null } : s
  })
}

type QueuedPayload = Partial<LiveShotRow> & { hole_score_id?: string; id?: string }

function parseQueued(raw: string): QueuedPayload | null {
  try {
    const p: unknown = JSON.parse(raw)
    return p && typeof p === 'object' ? (p as QueuedPayload) : null
  } catch {
    return null
  }
}

/**
 * The hole's shot numbers as the server has them before its queued adds: every other
 * shot moves down one for each added shot numbered below it. `rows` are the phone's
 * numbers (the adds included); the adds get no entry. Replaying the adds oldest first
 * through insert_shot (later shots up one, the new one at after + 1) gives back the
 * phone's numbers, so the sync can upload the hole's rows here first without colliding
 * on unique(hole_score_id, shot_number).
 */
export function rewindInsertNumbers(
  rows: ReadonlyArray<{ id: string; shotNumber: number }>,
  insertIds: readonly string[],
): Map<string, number> {
  const adds = new Set(insertIds)
  const addNumbers = rows.filter((r) => adds.has(r.id)).map((r) => r.shotNumber)
  const out = new Map<string, number>()
  for (const r of rows) {
    if (adds.has(r.id)) continue
    out.set(r.id, r.shotNumber - addNumbers.filter((n) => n < r.shotNumber).length)
  }
  return out
}

/** A shot of the hole as the phone's queue holds it (its numbers are the phone's). */
export interface ReplayShot {
  id: string
  shotNumber: number
  /** Queued: the server doesn't have it as the phone does. */
  pending: boolean
  startLat: number | null
  startLng: number | null
  distanceToTarget: number | null
}

/** One insert_shot call. */
export interface ReplayCall {
  id: string
  afterId: string
  startLat: number
  startLng: number
  distanceToTarget: number | null
}

export interface InsertReplayPlan {
  /** Adds to forget: the server has their shot (insert_shot ran, the app died
   *  before the local delete), or their shot is gone from the phone (deleted). */
  drop: string[]
  /** Adds that can never replay: their shot has no start to insert. */
  unplayable: string[]
  /** The hole's queued rows (not the adds) with their numbers on the server before the
   *  adds, uploaded first so each add's shot-it-goes-after is on the server. */
  rewind: Array<{ id: string; shotNumber: number }>
  /** The hole score to write before the calls: the queued score minus the strokes the
   *  calls add (insert_shot adds one each). Null: no score queued or no call to make. */
  score: number | null
  /** insert_shot calls, oldest add first. */
  calls: ReplayCall[]
}

/**
 * How the sync replays one hole's queued adds (oldest first). `shots` is every local
 * row of the hole, `onServer` the add ids the server already has, `queuedScore` the
 * latest score queued for the hole (null if none). Replaying `calls` after `rewind`
 * and `score` leaves the server with the phone's numbers and the queued score.
 */
export function planInsertReplay(
  shots: readonly ReplayShot[],
  adds: readonly QueuedInsert[],
  onServer: ReadonlySet<string>,
  queuedScore: number | null,
): InsertReplayPlan {
  const byId = new Map(shots.map((s) => [s.id, s]))
  const drop: string[] = []
  const unplayable: string[] = []
  const calls: ReplayCall[] = []
  for (const add of adds) {
    const s = byId.get(add.id)
    if (onServer.has(add.id) || !s) drop.push(add.id)
    else if (s.startLat == null || s.startLng == null) unplayable.push(add.id)
    else calls.push({ id: add.id, afterId: add.after, startLat: s.startLat, startLng: s.startLng, distanceToTarget: s.distanceToTarget })
  }
  const left = [...unplayable, ...calls.map((c) => c.id)]
  const leftIds = new Set(left)
  const rewound = rewindInsertNumbers(shots, left)
  const rewind = shots
    .filter((s) => s.pending && !leftIds.has(s.id))
    .map((s) => ({ id: s.id, shotNumber: rewound.get(s.id) ?? s.shotNumber }))
  return {
    drop,
    unplayable,
    rewind: left.length > 0 ? rewind : [],
    score: queuedScore != null && calls.length > 0 ? queuedScore - calls.length : null,
    calls,
  }
}

// The live round's ball: where "Mark my ball" puts the next shot's start.
// One reducer owns the rule so every path (GPS, drag, OB, save, hole change)
// answers the same question the same way (#1107).
import type { GeoPoint } from './shot-dispersion-geo'
import { isPuttShot, type CapturedShot, type ReviewedShotRow } from './round'
import { haversineYards } from './units'

type LatLng = GeoPoint

/** gps: the ball follows GPS. hand: the player placed it. replay: the OB shot's start. */
export type BallSource = 'gps' | 'hand' | 'replay'

/** How a shot's start was marked, stored as shots.start_source (#1873): a map
 *  tap, the average of the still fixes on the green, one GPS fix, or by hand. */
export type StartSource = 'tap' | 'still_avg' | 'gps' | 'hand'

export interface LiveBallState {
  ball: LatLng | null
  source: BallSource
  /** Latest fresh GPS fix, kept so GPS can take the ball back. */
  gps: LatLng | null
  /** The start of the last shot saved on this hole. */
  savedStart: LatLng | null
  /** When that shot was saved (epoch ms); null if the save didn't say. */
  savedAt: number | null
  /** The phone's step counter (#1123); null when there is none or it isn't allowed. */
  steps: StepCount | null
  /** Fixes since the player's last step (or the save), oldest first: averaged on the green. */
  stillFixes: LatLng[]
  /** How the player placed a 'hand' ball: a tap on the map or a drag. Null when the event didn't say. */
  placedBy: 'tap' | 'drag' | null
}

export interface StepCount {
  /** Steps counted since the counter started. */
  total: number
  /** `total` when the last shot was saved (or the hole began). */
  atSave: number
}

export type LiveBallEvent =
  | { type: 'fix'; lat: number; lng: number }
  /** The step counter is running and allowed; it counts from 0. */
  | { type: 'stepsOn' }
  /** Steps counted since `stepsOn`, delivered at `at` (epoch ms). */
  | { type: 'steps'; total: number; at: number }
  | { type: 'stepsOff' }
  /** The player dragged or tapped the ball: it holds there until the shot is saved. */
  | { type: 'placed'; at: LatLng; by?: 'tap' | 'drag' }
  /** Mark pins the start for the aim / putting step; it doesn't change where the ball comes from. */
  | { type: 'marked'; at: LatLng }
  | { type: 'shotSaved'; start: LatLng; at?: number }
  | { type: 'obSet'; start: LatLng }
  | { type: 'obUndone' }
  /** "Put the ball on my GPS spot": `at` is where the player's GPS dot is. */
  | { type: 'recenter'; at: LatLng }
  | { type: 'holeChanged' }
  /** Shot 1's starting spot before any fix arrives. */
  | { type: 'teeDefault'; tee: LatLng }

export const initialLiveBall: LiveBallState = {
  ball: null, source: 'gps', gps: null, savedStart: null, savedAt: null, steps: null, stillFixes: [], placedBy: null,
}

/** A step counter reports late: Android's TYPE_STEP_COUNTER up to 10 s (Android
 *  sensor docs), iOS's CMPedometer every few seconds. Until this long after a
 *  save, "no steps yet" proves nothing and GPS decides, as #1108. */
export const STEP_REPORT_LATENCY_MS = 10_000
// Enough fixes to average out drift (~10 cut the noise to a third) without
// holding a long stand.
const STILL_FIXES_MAX = 20

export function liveBall(state: LiveBallState, event: LiveBallEvent): LiveBallState {
  switch (event.type) {
    case 'fix': {
      // The ball is the raw fix, not a smoothed one: it shows where Mark will save.
      const gps = { lat: event.lat, lng: event.lng }
      const stillFixes = [...state.stillFixes, gps].slice(-STILL_FIXES_MAX)
      return { ...state, gps, stillFixes, ball: state.source === 'gps' ? gps : state.ball }
    }
    case 'stepsOn':
      return { ...state, steps: { total: 0, atSave: 0 } }
    case 'steps': {
      if (!state.steps) return state
      // A step: the average starts over from the next fix.
      const stepped = event.total > state.steps.total
      return {
        ...state,
        steps: { ...state.steps, total: event.total },
        stillFixes: stepped ? [] : state.stillFixes,
      }
    }
    case 'stepsOff':
      return { ...state, steps: null }
    case 'placed':
      return { ...state, ball: event.at, source: 'hand', placedBy: event.by ?? null }
    case 'marked':
      return { ...state, ball: event.at }
    case 'shotSaved':
      return {
        ...followGps(state),
        savedStart: event.start,
        savedAt: event.at ?? null,
        steps: atSave(state.steps),
        stillFixes: [],
      }
    case 'obSet':
      // Stroke and distance: the replay is played from where the OB shot was.
      return { ...state, ball: event.start, source: 'replay' }
    case 'obUndone':
      return followGps(state)
    case 'recenter':
      return followGps({ ...state, gps: event.at })
    case 'holeChanged':
      return { ...initialLiveBall, steps: atSave(state.steps) }
    case 'teeDefault':
      return state.ball ? state : { ...state, ball: event.tee }
  }
}

// The app's GPS filter (setMinDisplacement(1), useHoleState): a smaller move never arrives.
const MOVED_YD = 1.094 // 1 m

function followGps(state: LiveBallState): LiveBallState {
  return { ...state, source: 'gps', ball: state.gps ?? state.ball }
}

function atSave(steps: StepCount | null): StepCount | null {
  return steps && { total: steps.total, atSave: steps.total }
}

/** What Mark needs besides the ball: the clock and the pin. Without it, GPS alone decides (#1108). */
export interface MarkContext {
  now: number
  pin: LatLng | null
}

/** On the green with a step counter: whether the player walked since the save.
 *  Null when the counter can't say (none, off the green, no pin, or too soon). */
function stepsSay(state: LiveBallState, ctx: MarkContext | undefined): 'moved' | 'still' | null {
  const { steps, savedStart, savedAt, gps, source } = state
  if (!ctx?.pin || !steps || !savedStart || savedAt == null || source !== 'gps') return null
  const here = gps ?? savedStart
  if (haversineYards(here.lat, here.lng, ctx.pin.lat, ctx.pin.lng) > PUTTING_RADIUS_YARDS) return null
  if (steps.total > steps.atSave) return 'moved'
  return ctx.now - savedAt >= STEP_REPORT_LATENCY_MS ? 'still' : null
}

/** The step counter says the player hasn't moved since the last putt: GPS can't
 *  give a new spot, so Mark asks for a drag whatever GPS reads (#1123). */
export function stepsSayStill(state: LiveBallState, ctx: MarkContext): boolean {
  return stepsSay(state, ctx) === 'still'
}

// #1108: GPS still reads the saved start (or nothing).
function gpsOnSavedStart({ savedStart: s, gps }: LiveBallState): boolean {
  return !!s && (!gps || haversineYards(s.lat, s.lng, gps.lat, gps.lng) < MOVED_YD)
}

/** After a save, GPS still reads the saved start (or nothing): it restarts
 *  after each save and re-sends the spot the player stands on (#1108). On the
 *  green the step counter decides instead when it can (#1123): still → wait;
 *  walked → any fix since the last step will do. */
export function awaitingNewSpot(state: LiveBallState, ctx?: MarkContext): boolean {
  if (state.source !== 'gps' || !state.savedStart) return false
  const say = stepsSay(state, ctx)
  if (say === 'still') return true
  if (say === 'moved' && state.stillFixes.length > 0) return false
  return gpsOnSavedStart(state)
}

/** Where "Mark my ball" puts the shot's start: a held spot as placed, otherwise
 *  the latest GPS fix; none while awaiting a new spot after a save. On the green
 *  after a walk, the average of the fixes since the last step. */
export function markSpot(state: LiveBallState, ctx?: MarkContext): LatLng | null {
  if (state.source !== 'gps') return state.ball
  if (awaitingNewSpot(state, ctx)) return null
  if (stepsSay(state, ctx) === 'moved' && state.stillFixes.length > 0) return mean(state.stillFixes)
  return state.gps ?? state.ball
}

/** How markSpot got its spot, for shots.start_source (#1873). Null when that
 *  says nothing about the player's mark: no spot yet, the OB replay spot (the
 *  OB shot's start), a placement that didn't say how, or the tee before a fix. */
export function markStartSource(state: LiveBallState, ctx?: MarkContext): StartSource | null {
  if (state.source === 'hand') return state.placedBy === 'tap' ? 'tap' : state.placedBy === 'drag' ? 'hand' : null
  if (state.source !== 'gps' || awaitingNewSpot(state, ctx)) return null
  if (stepsSay(state, ctx) === 'moved' && state.stillFixes.length > 0) return 'still_avg'
  return state.gps ? 'gps' : null
}

/** The start_source an edit of a recorded shot writes: a start that moved was
 *  placed again, by a tap or by hand (owner 2026-12-18, "if it's moved it should
 *  be updated"). Undefined = leave the column as it is: the edit didn't touch
 *  the start (an aim or finish change) or put it back on the same spot. A
 *  null `prev` (no start known) counts as moved. */
export function startSourceAfterMove(
  prev: LatLng | null,
  next: LatLng | null | undefined,
  by: 'tap' | 'drag' = 'drag',
): StartSource | undefined {
  if (next == null) return undefined
  if (prev != null && prev.lat === next.lat && prev.lng === next.lng) return undefined
  return by === 'tap' ? 'tap' : 'hand'
}

function mean(points: readonly LatLng[]): LatLng {
  const n = points.length
  return {
    lat: points.reduce((a, p) => a + p.lat, 0) / n,
    lng: points.reduce((a, p) => a + p.lng, 0) / n,
  }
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
  /** Where it finished. Optional: offline caches written before #1811 lack them. */
  end_lat?: number | null
  end_lng?: number | null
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
  /** The id of the hole's latest row when it is stored with no end, and isn't a made
   *  putt: the next Mark is where it finished. A row read without the end columns
   *  doesn't count (unknown, not empty). Lets a hole resumed after an app kill end
   *  the shot played before it (#1811). */
  awaitingEnd: string | null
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
      end_lat: p.end_lat,
      end_lng: p.end_lng,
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
    awaitingEnd:
      last?.id && last.end_lat === null && last.end_lng === null && last.putt_result !== 'made' ? last.id : null,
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

/**
 * A shot end still queued for a shot the server already has (#1827: the next Mark came
 * with no signal) is newer than the server row's empty end. Without it, a hole reopened
 * before the end syncs reads that shot as still awaiting its end, and the next Mark
 * writes it again from a different spot.
 */
export function overlayQueuedEnds<T extends { id: string; end_lat?: number | null; end_lng?: number | null }>(
  remote: readonly T[],
  ends: ReadonlyArray<{ id: string; end_lat: number; end_lng: number }>,
): T[] {
  const byId = new Map(ends.map((e) => [e.id, e]))
  return remote.map((s) => {
    const e = byId.get(s.id)
    return e ? { ...s, end_lat: e.end_lat, end_lng: e.end_lng } : s
  })
}

/**
 * Hole-score writes still queued on the phone are newer than the server's rows. Without
 * them a round reopened on a weak signal reads a hole's score as 0, resumes on the hole
 * before it and counts its shots again (#1812). `patches` oldest first; each value is
 * absolute, so the latest wins.
 */
export function overlayQueuedScores<T extends { id: string }>(
  scores: readonly T[],
  patches: ReadonlyArray<{ hole_score_id: string; patch: string }>,
): T[] {
  const byId = new Map<string, object>()
  for (const p of patches) {
    byId.set(p.hole_score_id, { ...byId.get(p.hole_score_id), ...parseQueued(p.patch) })
  }
  return scores.map((s) => {
    const patch = byId.get(s.id)
    return patch ? { ...s, ...patch } : s
  })
}

/** The number a new shot is stored with: the screen's, unless the phone already holds a
 *  shot of the hole numbered that high (the screen hadn't loaded it yet, #1812). */
export function nextShotNumber(onScreen: number, stored: readonly number[]): number {
  return Math.max(onScreen, ...stored.map((n) => n + 1))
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

/** GPS drift on a still player stays well inside this (a few metres). */
export const AT_START_YARDS = 10
/** On the green a missed putt is often only a few yards on, so 10 yd would
 *  keep the header on the putt just played. About a yard (owner pick): GPS
 *  noise can pass it, but that only moves the header to the next putt, which
 *  is the stroke a player who has putted is about to play anyway. */
export const AT_START_GREEN_YARDS = 1

/** The GPS ball still stands where the hole's last saved shot was played from:
 *  the player marked it and hasn't walked off yet. A ball placed by hand or on
 *  the OB replay spot is the next shot's. `lastStartOnGreen` = that shot was a
 *  putt. */
export function standsAtLastStart(
  source: BallSource,
  ball: LatLng | null,
  lastStart: LatLng | null,
  lastStartOnGreen: boolean,
): boolean {
  const radius = lastStartOnGreen ? AT_START_GREEN_YARDS : AT_START_YARDS
  return source === 'gps' && !!ball && !!lastStart &&
    haversineYards(ball.lat, ball.lng, lastStart.lat, lastStart.lng) < radius
}

/**
 * The live header's "Nth shot": the stroke the player is at, penalty strokes
 * counted. A Mark is the start of the shot about to be played, so while the
 * player still stands there (`atLastStart`) it is that saved shot ("first
 * shot" on the tee after marking it); once they walk off, or mark the next
 * spot, it is the next one. `rows` = the hole's saved shot rows; `obs` = the
 * OB flag of each one with a start.
 */
export function liveStrokeNumber(rows: number, obs: readonly boolean[], atLastStart: boolean): number {
  const strokes = rows + obs.filter(Boolean).length
  return atLastStart && rows > 0 ? strokes : strokes + 1
}

/**
 * Played-hole mode's selected shot, an index into the hole's shots: the one
 * the player picked, else the first. A finished hole opens with none (#1875):
 * it reads as finished, its score in the header and no distance from the tee,
 * until the player picks a shot.
 */
export function playedHoleShotIndex(picked: number | null, finished: boolean): number | null {
  return picked ?? (finished ? null : 0)
}

/** Played-hole mode's header stroke: the selected shot's, the penalty strokes
 *  before it counted; none while no shot is selected. */
export function playedHoleStroke(index: number | null, obs: readonly boolean[]): number | null {
  return index == null ? null : index + 1 + obs.slice(0, index).filter(Boolean).length
}

/** The end-of-hole review's row label: the row's stroke, as the header and the
 *  dock count them (#1910), each OB or Penalty before it a stroke (the Score
 *  ticker's count). */
export function reviewedShotStroke(
  rows: readonly Pick<ReviewedShotRow, 'shotResult' | 'penalty'>[],
  index: number,
): number {
  return playedHoleStroke(index, rows.map((r) => r.shotResult === 'ob' || !!r.penalty))!
}

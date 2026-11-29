import { describe, expect, it } from 'vitest'
import { liveHoleShots, rewindInsertNumbers, type LiveShotRow } from '../live-ball'

// Positions near Whistling Straits hole 1.
const TEE = { lat: 43.849856, lng: -87.734575 }
const FAIRWAY = { lat: 43.84906, lng: -87.733 }
const DROP = { lat: 43.8488, lng: -87.7326 }
const GREEN = { lat: 43.8481, lng: -87.7311 }
const HS = 'hs-1'

const row = (id: string, at: { lat: number; lng: number } | null, extra: Partial<LiveShotRow> = {}): LiveShotRow => ({
  id,
  club: null,
  lie_type: null,
  start_lat: at?.lat ?? null,
  start_lng: at?.lng ?? null,
  ob: false,
  putt_result: null,
  ...extra,
})
// A queued payload as the phone's SQLite queue stores it (a shots insert, as JSON).
const queued = (id: string | undefined, at: { lat: number; lng: number } | null, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    id,
    hole_score_id: HS,
    user_id: 'u1',
    shot_number: 0,
    start_lat: at?.lat ?? null,
    start_lng: at?.lng ?? null,
    ...extra,
  })
const server = (...rows: LiveShotRow[]) => ({ holeScoreId: HS, rows })
const ids = (r: ReturnType<typeof liveHoleShots>) => r.shots.map((s) => s.id)
const obs = (r: ReturnType<typeof liveHoleShots>) => r.shots.map((s) => s.ob)

describe('liveHoleShots: one list of the live hole shots', () => {
  it('server rows come first, then queued shots in queue order; the next shot is count + 1', () => {
    // 2 server rows + 1 queued = 3 stored → the next shot is number 4.
    const r = liveHoleShots(HS, server(row('s1', TEE), row('s2', FAIRWAY)), [queued('q3', GREEN)])
    expect(ids(r)).toEqual(['s1', 's2', 'q3'])
    expect(r.shots.map((s) => s.start)).toEqual([TEE, FAIRWAY, GREEN])
    expect(r.count).toBe(3)
  })

  it('OB then re-tee: the penalty flag stays on the OB shot, the replay from the same spot is clean', () => {
    // Shot 1 from the tee went OB (synced); shot 2 is the re-tee from the same tee, still queued.
    const r = liveHoleShots(HS, server(row('s1', TEE, { ob: true })), [queued('q2', TEE)])
    expect(ids(r)).toEqual(['s1', 'q2'])
    expect(obs(r)).toEqual([true, false])
    expect(r.shots[1]!.start).toEqual(r.shots[0]!.start)
    // Struck rows only (penalty strokes are added by the caller): 2 rows → next shot 3.
    expect(r.count).toBe(2)
  })

  it('an OB marked on a still-queued shot lands on that shot', () => {
    // The OB key patches `ob` into the queued payload before it syncs.
    const r = liveHoleShots(HS, server(row('s1', TEE)), [queued('q2', FAIRWAY, { ob: true }), queued('q3', FAIRWAY)])
    expect(obs(r)).toEqual([false, true, false])
  })

  it('a row with no start counts for numbering but is not on the map, and the flags after it stay on their own shots', () => {
    // s2 has no start (never placed). Stored rows: s1, s2, s3, q4 = 4 → next 5. Placed: s1, s3, q4.
    // OB is on s3: in the placed list that is index 1, not index 2.
    const r = liveHoleShots(
      HS,
      server(row('s1', TEE), row('s2', null), row('s3', FAIRWAY, { ob: true })),
      [queued('q4', FAIRWAY)],
    )
    expect(ids(r)).toEqual(['s1', 's3', 'q4'])
    expect(obs(r)).toEqual([false, true, false])
    expect(r.count).toBe(4)
  })

  it('a drop: the shot after a penalty is played from the drop spot', () => {
    const r = liveHoleShots(HS, server(row('s1', TEE), row('s2', FAIRWAY)), [queued('q3', DROP)])
    expect(r.shots[2]).toEqual({
      id: 'q3',
      number: 3,
      start: DROP,
      ob: false,
      captured: { club: null, lie_type: null, putt_result: null, putt_distance_ft: null },
      aim: null,
    })
  })

  it('after a delete the next number follows what is stored, not the deleted shot', () => {
    // Shot 2 of 3 was deleted; delete_shot renumbered the server to 1, 2. With one queued
    // shot: 2 + 1 = 3 stored → next 4.
    const r = liveHoleShots(HS, server(row('s1', TEE), row('s3', FAIRWAY)), [queued('q4', GREEN)])
    expect(ids(r)).toEqual(['s1', 's3', 'q4'])
    expect(r.count).toBe(3)
  })

  it('a queued payload without an id counts but is not listed; a malformed one is ignored', () => {
    // Stored: s1 + the id-less one = 2 (the malformed one is not a shot of this hole).
    const r = liveHoleShots(HS, server(row('s1', TEE)), [queued(undefined, FAIRWAY), '{not json'])
    expect(ids(r)).toEqual(['s1'])
    expect(r.count).toBe(2)
  })

  it('carries the saved putt length, server or queued; a cache row without it reads null', () => {
    const r = liveHoleShots(
      HS,
      server(row('s1', TEE), row('s2', GREEN, { lie_type: 'green', putt_distance_ft: 18 })),
      [queued('q3', GREEN, { lie_type: 'green', putt_distance_ft: 4 })],
    )
    expect(r.shots.map((s) => s.captured.putt_distance_ft)).toEqual([null, 18, 4])
  })

  it('carries the stored club, lie and putt result per shot (#1038)', () => {
    const r = liveHoleShots(
      HS,
      server(row('s1', TEE, { club: 'driver' })),
      [queued('q2', GREEN, { club: 'putter', lie_type: 'green', putt_result: 'made' })],
    )
    expect(r.shots.map((s) => s.captured)).toEqual([
      { club: 'driver', lie_type: null, putt_result: null, putt_distance_ft: null },
      { club: 'putter', lie_type: 'green', putt_result: 'made', putt_distance_ft: null },
    ])
  })

  it('counts putts across server and queued rows, placed or not', () => {
    // Server: s1 tee, s2 green (no start). Queued: q3 green. Putts = 2.
    const r = liveHoleShots(
      HS,
      server(row('s1', TEE), row('s2', null, { lie_type: 'green' })),
      [queued('q3', GREEN, { lie_type: 'green' })],
    )
    expect(r.putts).toBe(2)
  })

  it('the latest row decides holed/putt: a queued shot outranks the server rows', () => {
    const madeOnServer = server(row('s1', TEE), row('s2', GREEN, { lie_type: 'green', putt_result: 'made' }))
    expect(liveHoleShots(HS, madeOnServer, [])).toMatchObject({ lastHoled: true, lastPutt: true })
    // A later queued chip from off the green: not holed, not a putt.
    expect(liveHoleShots(HS, madeOnServer, [queued('q3', FAIRWAY)])).toMatchObject({ lastHoled: false, lastPutt: false })
    const madeQueued = [queued('q3', GREEN, { lie_type: 'green', putt_result: 'made' })]
    expect(liveHoleShots(HS, server(row('s1', TEE)), madeQueued)).toMatchObject({ lastHoled: true, lastPutt: true })
  })

  it("another hole's rows don't show under this hole (the render before a hole switch clears them)", () => {
    const old = { holeScoreId: 'hs-0', rows: [row('o1', TEE, { ob: true })] }
    const oldQueued = JSON.stringify({ id: 'o2', hole_score_id: 'hs-0', start_lat: 1, start_lng: 2 })
    const r = liveHoleShots(HS, old, [oldQueued])
    expect(r).toEqual({ shots: [], count: 0, putts: 0, lastHoled: false, lastPutt: false })
    // No hole score yet: nothing.
    expect(liveHoleShots(null, server(row('s1', TEE)), [queued('q2', FAIRWAY)]).count).toBe(0)
  })
})

describe('liveHoleShots: saved aims (#1483)', () => {
  it('carries the saved aim, server or queued; a cache row from before the aim was read, or half an aim, reads null', () => {
    const r = liveHoleShots(
      HS,
      server(row('s1', TEE, { aim_lat: FAIRWAY.lat, aim_lng: FAIRWAY.lng }), row('s2', FAIRWAY), row('s3', DROP, { aim_lat: 1, aim_lng: null })),
      [queued('q4', DROP, { aim_lat: GREEN.lat, aim_lng: GREEN.lng })],
    )
    expect(r.shots.map((s) => s.aim)).toEqual([FAIRWAY, null, null, GREEN])
  })
})

// Add a shot offline (2026-11-28): the inserted shot is queued with the shot it goes after,
// and shows there until the server's insert_shot has run.
describe('liveHoleShots: shots added after another one', () => {
  it('an added shot shows right after the shot it was added after, and the numbers follow the list', () => {
    // Server: s1, s2, s3. Added after s1 while offline: x.
    const r = liveHoleShots(
      HS,
      server(row('s1', TEE), row('s2', FAIRWAY), row('s3', GREEN)),
      [queued('x', DROP)],
      [{ id: 'x', after: 's1' }],
    )
    expect(ids(r)).toEqual(['s1', 'x', 's2', 's3'])
    expect(r.shots.map((s) => s.number)).toEqual([1, 2, 3, 4])
    expect(r.count).toBe(4)
  })

  it('added after a queued shot; two adds after the same shot put the newer one first', () => {
    // Insert after A twice: the second insert lands directly after A, ahead of the first.
    const r = liveHoleShots(
      HS,
      server(row('s1', TEE)),
      [queued('q2', FAIRWAY), queued('q3', GREEN), queued('x', DROP), queued('y', DROP)],
      [{ id: 'x', after: 'q2' }, { id: 'y', after: 'q2' }],
    )
    expect(ids(r)).toEqual(['s1', 'q2', 'y', 'x', 'q3'])
  })

  it('an add after an added shot follows it', () => {
    const r = liveHoleShots(
      HS,
      server(row('s1', TEE), row('s2', GREEN)),
      [queued('x', FAIRWAY), queued('y', DROP)],
      [{ id: 'x', after: 's1' }, { id: 'y', after: 'x' }],
    )
    expect(ids(r)).toEqual(['s1', 'x', 'y', 's2'])
  })

  it('the latest shot is the last in the list, not the last queued: an add before a made putt keeps the hole holed', () => {
    const r = liveHoleShots(
      HS,
      server(row('s1', TEE), row('s2', GREEN, { lie_type: 'green', putt_result: 'made' })),
      [queued('x', FAIRWAY)],
      [{ id: 'x', after: 's1' }],
    )
    expect(r).toMatchObject({ lastHoled: true, lastPutt: true })
  })

  it('an add queued ahead of the shot it goes after (that shot re-queued later) still follows it', () => {
    // The review re-queues a purged shot as a new row, so it can sit behind the add in the queue.
    const r = liveHoleShots(HS, server(row('s1', TEE)), [queued('x', DROP), queued('q2', FAIRWAY), queued('q3', GREEN)], [{ id: 'x', after: 'q2' }])
    expect(ids(r)).toEqual(['s1', 'q2', 'x', 'q3'])
  })

  it('an add whose shot is gone from the list stays where the queue put it', () => {
    const r = liveHoleShots(HS, server(row('s1', TEE)), [queued('x', DROP)], [{ id: 'x', after: 'gone' }])
    expect(ids(r)).toEqual(['s1', 'x'])
  })
})

// The sync rewinds a hole to before its queued adds, uploads its rows there, then replays
// each add through insert_shot, which moves the later shots up one on the server.
describe('rewindInsertNumbers: the hole as the server has it before the queued adds', () => {
  it('shots after an add move down one; shots before it keep their number; the add itself has none', () => {
    // Phone: s1=1, x=2 (added), s2=3, s3=4. Server before the add: s1=1, s2=2, s3=3.
    const m = rewindInsertNumbers(
      [{ id: 's1', shotNumber: 1 }, { id: 'x', shotNumber: 2 }, { id: 's2', shotNumber: 3 }, { id: 's3', shotNumber: 4 }],
      ['x'],
    )
    expect([...m.entries()]).toEqual([['s1', 1], ['s2', 2], ['s3', 3]])
  })

  it('two adds: each shot moves down by the adds before it', () => {
    // Phone: s1=1, x=2, s2=3, y=4, s3=5.
    const m = rewindInsertNumbers(
      [{ id: 's3', shotNumber: 5 }, { id: 'y', shotNumber: 4 }, { id: 's2', shotNumber: 3 }, { id: 'x', shotNumber: 2 }, { id: 's1', shotNumber: 1 }],
      ['x', 'y'],
    )
    expect(m.get('s1')).toBe(1)
    expect(m.get('s2')).toBe(2)
    expect(m.get('s3')).toBe(3)
    expect(m.has('x') || m.has('y')).toBe(false)
  })

  it('replaying the adds in order on the rewound hole gives back the phone numbers', () => {
    // Phone after: add x after s1, then y after s2 → s1, x, s2, y, s3.
    const phone = [
      { id: 's1', shotNumber: 1 }, { id: 'x', shotNumber: 2 }, { id: 's2', shotNumber: 3 },
      { id: 'y', shotNumber: 4 }, { id: 's3', shotNumber: 5 },
    ]
    const ops = [{ id: 'x', after: 's1' }, { id: 'y', after: 's2' }]
    const server = new Map(rewindInsertNumbers(phone, ops.map((o) => o.id)))
    // insert_shot: later shots move up one, the new one takes after + 1.
    for (const op of ops) {
      const at = server.get(op.after)!
      for (const [id, n] of server) if (n > at) server.set(id, n + 1)
      server.set(op.id, at + 1)
    }
    expect(Object.fromEntries(server)).toEqual(Object.fromEntries(phone.map((p) => [p.id, p.shotNumber])))
  })
})

import { describe, expect, it } from 'vitest'
import { liveHoleShots, overlayLocalEdits, overlayQueuedEnds, planInsertReplay, rewindInsertNumbers, type LiveShotRow, type ReplayShot } from '../live-ball'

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
    start_lat: at?.lat ?? null,
    start_lng: at?.lng ?? null,
    ...extra,
  })
const server = (...rows: LiveShotRow[]) => ({ holeScoreId: HS, rows })
const ids = (r: ReturnType<typeof liveHoleShots>) => r.shots.map((s) => s.id)
const obs = (r: ReturnType<typeof liveHoleShots>) => r.shots.map((s) => s.ob)

describe('liveHoleShots: the shot the next Mark ends (#1811)', () => {
  const ended = { end_lat: FAIRWAY.lat, end_lng: FAIRWAY.lng }
  const open = { end_lat: null, end_lng: null }

  it('after an app kill, the latest shot with no end, from the server or the queue', () => {
    // Shot 2 synced before the kill: only the server has it.
    expect(liveHoleShots(HS, server(row('s1', TEE, ended), row('s2', FAIRWAY, open)), []).awaitingEnd).toBe('s2')
    // Shot 2 was still queued: the queue has it (a live save stores end_* null).
    expect(liveHoleShots(HS, server(row('s1', TEE, ended)), [queued('q2', FAIRWAY, open)]).awaitingEnd).toBe('q2')
  })

  it('none when the latest shot already has its end: an earlier open shot is never ended by a later Mark', () => {
    const r = liveHoleShots(HS, server(row('s1', TEE, open), row('s2', FAIRWAY, ended)), [])
    expect(r.awaitingEnd).toBeNull()
  })

  it('none after a made putt, and none for a row read without the end columns (an old offline cache)', () => {
    const holed = liveHoleShots(HS, server(row('s1', TEE, ended)), [queued('q2', GREEN, { ...open, putt_result: 'made' })])
    expect(holed.awaitingEnd).toBeNull()
    expect(liveHoleShots(HS, server(row('s1', TEE)), []).awaitingEnd).toBeNull()
    expect(liveHoleShots(HS, null, []).awaitingEnd).toBeNull()
  })

  it('none when the server shot\'s end is still queued on the phone (#1827): a reopened hole is not ended twice', () => {
    const remote = [row('s1', TEE, ended), row('s2', FAIRWAY, open)]
    const ends = [{ id: 's2', end_lat: DROP.lat, end_lng: DROP.lng }, { id: 'elsewhere', end_lat: 1, end_lng: 2 }]
    const overlaid = overlayQueuedEnds(remote, ends)
    expect(liveHoleShots(HS, server(...overlaid), []).awaitingEnd).toBeNull()
    expect(overlaid[1]).toEqual({ ...remote[1], end_lat: DROP.lat, end_lng: DROP.lng })
    expect(overlaid[0]).toBe(remote[0])
    // Nothing queued: the open shot still awaits its end.
    expect(liveHoleShots(HS, server(...overlayQueuedEnds(remote, [])), []).awaitingEnd).toBe('s2')
  })
})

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
    expect(r).toEqual({ shots: [], count: 0, putts: 0, lastHoled: false, lastPutt: false, awaitingEnd: null })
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

  it('a shot is numbered as stored, not by its place: a gap left by a shot set apart stays', () => {
    // s2 was refused by the server and set apart on the phone: the server has 1 and 3.
    // An add after s3 must go in as 4 (insert_shot: after's stored number + 1), not 3.
    const r = liveHoleShots(HS, server(row('s1', TEE, { shot_number: 1 }), row('s3', FAIRWAY, { shot_number: 3 })), [])
    expect(r.shots.map((s) => s.number)).toEqual([1, 3])
  })

  it('a server row behind a queued add is numbered as the phone has it: one up per add ahead of it', () => {
    // Server: s1=1, s3=3 (gap). x added after s1 on the phone as 2, so the phone moved s3 to 4;
    // the server still says 3 until insert_shot runs.
    const r = liveHoleShots(
      HS,
      server(row('s1', TEE, { shot_number: 1 }), row('s3', GREEN, { shot_number: 3 })),
      [queued('x', DROP, { shot_number: 2 })],
      [{ id: 'x', after: 's1' }],
    )
    expect(r.shots.map((s) => [s.id, s.number])).toEqual([['s1', 1], ['x', 2], ['s3', 4]])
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

describe('planInsertReplay: how the sync replays a hole\'s queued adds', () => {
  const shot = (id: string, shotNumber: number, pending: boolean, at: { lat: number; lng: number } | null = FAIRWAY): ReplayShot => ({
    id,
    shotNumber,
    pending,
    startLat: at?.lat ?? null,
    startLng: at?.lng ?? null,
    distanceToTarget: 120,
  })

  it('one add: the later queued shots go up at their old numbers, the score drops by the add, then insert_shot', () => {
    // Phone: s1=1 (synced), x=2 (added after s1), s2=3, s3=4 (queued). Queued score 4.
    // Server before the add: s1=1, s2=2, s3=3, so the score written first is 4 − 1 = 3
    // (0065: not below the 3 rows), and insert_shot takes it back to 4.
    const plan = planInsertReplay(
      [shot('s1', 1, false, TEE), shot('x', 2, true, DROP), shot('s2', 3, true), shot('s3', 4, true, GREEN)],
      [{ id: 'x', after: 's1' }],
      new Set(),
      4,
    )
    expect(plan).toEqual({
      drop: [],
      unplayable: [],
      rewind: [{ id: 's2', shotNumber: 2 }, { id: 's3', shotNumber: 3 }],
      score: 3,
      calls: [{ id: 'x', afterId: 's1', startLat: DROP.lat, startLng: DROP.lng, distanceToTarget: 120 }],
    })
  })

  it('an add the server already has is dropped; with none left there is nothing to rewind or score', () => {
    const plan = planInsertReplay(
      [shot('s1', 1, false), shot('x', 2, true), shot('s2', 3, true)],
      [{ id: 'x', after: 's1' }],
      new Set(['x']),
      3,
    )
    expect(plan).toEqual({ drop: ['x'], unplayable: [], rewind: [], score: null, calls: [] })
  })

  it('one of two adds already ran: only the other one rewinds the hole', () => {
    // Phone: s1=1, x=2 (on the server already), s2=3, y=4 (added after s2), s3=5. Server
    // now: s1=1, x=2, s2=3, s3=4. Only y is left: s2 stays 3, s3 goes up at 4, x (queued
    // for its full payload) at 2. Queued score 5 → 4 before y's call.
    const plan = planInsertReplay(
      [shot('s1', 1, false), shot('x', 2, true), shot('s2', 3, true), shot('y', 4, true), shot('s3', 5, true)],
      [{ id: 'x', after: 's1' }, { id: 'y', after: 's2' }],
      new Set(['x']),
      5,
    )
    expect(plan.drop).toEqual(['x'])
    expect(plan.rewind).toEqual([{ id: 'x', shotNumber: 2 }, { id: 's2', shotNumber: 3 }, { id: 's3', shotNumber: 4 }])
    expect(plan.score).toBe(4)
    expect(plan.calls.map((c) => [c.id, c.afterId])).toEqual([['y', 's2']])
  })

  it('an add whose shot was deleted on the phone is dropped', () => {
    const plan = planInsertReplay([shot('s1', 1, false)], [{ id: 'gone', after: 's1' }], new Set(), 1)
    expect(plan).toEqual({ drop: ['gone'], unplayable: [], rewind: [], score: null, calls: [] })
  })

  it('an add with no start can never be inserted: it is set apart, the rest of the hole still rewinds', () => {
    // Phone: s1=1, x=2 (no start), s2=3. x is not on the server, so s2 goes up at 2.
    // No call is left, so no score write: the queued score drains as usual.
    const plan = planInsertReplay(
      [shot('s1', 1, false), shot('x', 2, true, null), shot('s2', 3, true)],
      [{ id: 'x', after: 's1' }],
      new Set(),
      3,
    )
    expect(plan).toEqual({ drop: [], unplayable: ['x'], rewind: [{ id: 's2', shotNumber: 2 }], score: null, calls: [] })
  })

  it('no queued score: the calls run without a score write', () => {
    const plan = planInsertReplay([shot('s1', 1, false), shot('x', 2, true)], [{ id: 'x', after: 's1' }], new Set(), null)
    expect(plan.score).toBeNull()
    expect(plan.calls).toHaveLength(1)
  })
})

describe('overlayLocalEdits: a queued edit outranks the server row', () => {
  it('an unholed putt reads as not made while its edit is still queued; other shots keep the server value', () => {
    const remote = [row('s1', TEE), row('p2', GREEN, { putt_result: 'made' }), row('p3', GREEN, { putt_result: 'made' })]
    const out = overlayLocalEdits(remote, [{ id: 'p2', putt_result: null }, { id: 'elsewhere', putt_result: 'made' }])
    expect(out.map((s) => s.putt_result)).toEqual([null, null, 'made'])
    // Everything else on the row stays the server's.
    expect(out[1]).toEqual({ ...remote[1], putt_result: null })
  })

  it('a queued edit without a putt result clears it; nothing queued leaves the rows as they are', () => {
    const remote = [row('p1', GREEN, { putt_result: 'made' })]
    expect(overlayLocalEdits(remote, [{ id: 'p1' }])[0]!.putt_result).toBeNull()
    expect(overlayLocalEdits(remote, [])).toEqual(remote)
  })
})

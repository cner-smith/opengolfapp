import { describe, expect, it } from 'vitest'
import { awaitingNewSpot, initialLiveBall, liveBall, markSpot, markStartSource, startSourceAfterMove, STEP_REPORT_LATENCY_MS, liveStrokeNumber, playedHoleShotIndex, playedHoleStroke, reviewedShotStroke, standsAtLastStart, stepsSayStill, tapToMarkNearPin, type LiveBallEvent, type LiveBallState } from '../live-ball'

// Positions near Whistling Straits hole 1.
const TEE = { lat: 43.849856, lng: -87.734575 }
const FAIRWAY = { lat: 43.84906, lng: -87.733 }
const DRAGGED = { lat: 43.8492, lng: -87.7332 }
const GREEN = { lat: 43.8481, lng: -87.7311 }
const fix = (p: { lat: number; lng: number }): LiveBallEvent => ({ type: 'fix', ...p })
const saved = (start: { lat: number; lng: number }): LiveBallEvent => ({ type: 'shotSaved', start })
const run = (events: LiveBallEvent[], from: LiveBallState = initialLiveBall) => events.reduce(liveBall, from)

describe('liveBall: where Mark puts the next shot', () => {
  it('a ball placed by hand holds through GPS fixes until the shot is saved, then follows GPS', () => {
    const held = run([fix(TEE), { type: 'placed', at: DRAGGED }, fix(FAIRWAY)])
    expect(held.ball).toEqual(DRAGGED)
    expect(held.source).toBe('hand')

    const after = run([saved(DRAGGED)], held)
    expect(after.source).toBe('gps')
    expect(after.ball).toEqual(FAIRWAY)
  })

  it('OB puts the ball at the OB shot start and holds it; Undo hands the ball back to GPS (#1090)', () => {
    const ob = run([fix(TEE), saved(TEE), fix(FAIRWAY), { type: 'obSet', start: TEE }, fix(FAIRWAY)])
    expect(ob.ball).toEqual(TEE)
    expect(ob.source).toBe('replay')

    // The player walks on after undoing: the ball must follow, not stay on the OB start.
    const undone = run([{ type: 'obUndone' }], ob)
    expect(undone.source).toBe('gps')
    expect(undone.ball).toEqual(FAIRWAY)
  })

  it('just-track (Mark saves at once) follows GPS for every shot on the hole, not just the first', () => {
    const marks: Array<{ lat: number; lng: number } | null> = []
    let s = initialLiveBall
    for (const at of [TEE, FAIRWAY, GREEN]) {
      s = run([fix(at)], s)
      marks.push(s.ball)
      s = run([{ type: 'placed', at: s.ball! }, saved(s.ball!)], s)
    }
    expect(marks).toEqual([TEE, FAIRWAY, GREEN])
  })

  it('"Put the ball on my GPS spot" takes a placed ball back to GPS', () => {
    const s = run([fix(TEE), { type: 'placed', at: DRAGGED }, fix(FAIRWAY), { type: 'recenter', at: FAIRWAY }])
    expect(s.source).toBe('gps')
    expect(s.ball).toEqual(FAIRWAY)
  })

  it('a new hole starts clean: the last hole\'s fix must not become the new tee shot\'s start', () => {
    const s = run([fix(GREEN), { type: 'placed', at: DRAGGED }, { type: 'holeChanged' }, { type: 'teeDefault', tee: TEE }])
    expect(s.source).toBe('gps')
    expect(markSpot(s)).toEqual(TEE)
  })

  it('the tee is only a starting default: it never replaces a ball that is already there', () => {
    expect(run([{ type: 'teeDefault', tee: TEE }]).ball).toEqual(TEE)
    expect(run([fix(FAIRWAY), { type: 'teeDefault', tee: TEE }]).ball).toEqual(FAIRWAY)
  })

  it('the ball on screen is the latest fix, so it shows exactly where Mark will save the shot (#1108)', () => {
    const s = run([fix(TEE), fix(FAIRWAY), fix(GREEN)])
    expect(s.ball).toEqual(GREEN)
    expect(markSpot(s)).toEqual(GREEN)
  })

  it('after a save, Mark has no spot until GPS moves off the saved start: the old one is never reused (#1108)', () => {
    const s = run([fix(TEE), saved(TEE)])
    expect(awaitingNewSpot(s)).toBe(true)
    expect(markSpot(s)).toBeNull()
    // GPS restarting after the save re-sends the spot the player is still standing on.
    expect(markSpot(run([fix(TEE)], s))).toBeNull()

    const moved = run([fix(FAIRWAY)], s)
    expect(awaitingNewSpot(moved)).toBe(false)
    expect(markSpot(moved)).toEqual(FAIRWAY)
  })

  it('a shot saved before any GPS fix still waits: the first fix may be the saved spot re-sent', () => {
    const s = run([{ type: 'teeDefault', tee: TEE }, saved(TEE)])
    expect(markSpot(s)).toBeNull()
    expect(markSpot(run([fix(TEE)], s))).toBeNull()
    expect(markSpot(run([fix(FAIRWAY)], s))).toEqual(FAIRWAY)
  })

  it('a shot started from a dragged spot does not block the player standing elsewhere', () => {
    const s = run([fix(TEE), { type: 'placed', at: DRAGGED }, saved(DRAGGED)])
    expect(markSpot(s)).toEqual(TEE)
  })

  it('"Put the ball on my GPS spot" on the saved start is still the old spot', () => {
    expect(markSpot(run([fix(TEE), saved(TEE), { type: 'recenter', at: TEE }]))).toBeNull()
  })

  it('after a save, a ball the player places or puts on their GPS spot is a spot Mark can use', () => {
    expect(markSpot(run([fix(TEE), saved(TEE), { type: 'placed', at: DRAGGED }]))).toEqual(DRAGGED)
    expect(markSpot(run([fix(TEE), saved(TEE), { type: 'recenter', at: FAIRWAY }]))).toEqual(FAIRWAY)
  })

  it('Mark uses the held spot when the ball was placed by hand or sits on the replay spot', () => {
    expect(markSpot(run([fix(TEE), { type: 'placed', at: DRAGGED }, fix(FAIRWAY)]))).toEqual(DRAGGED)
    expect(markSpot(run([fix(FAIRWAY), { type: 'obSet', start: TEE }, fix(GREEN)]))).toEqual(TEE)
  })

  it('recenter with no fresh fix yet snaps to the GPS position the app has', () => {
    const s = run([{ type: 'teeDefault', tee: TEE }, { type: 'placed', at: DRAGGED }, { type: 'recenter', at: FAIRWAY }])
    expect(s.source).toBe('gps')
    expect(s.ball).toEqual(FAIRWAY)
  })

  it('backing out of the aim after Mark leaves the ball following GPS', () => {
    // Mark pins the start for the aim step; Re-place / Not on the green return to placing the ball.
    const s = run([fix(TEE), { type: 'marked', at: TEE }, fix(FAIRWAY)])
    expect(s.source).toBe('gps')
    expect(markSpot(s)).toEqual(FAIRWAY)
  })

  it('Mark keeps a hand-placed ball held: the player chose that spot', () => {
    const s = run([fix(TEE), { type: 'placed', at: DRAGGED }, { type: 'marked', at: DRAGGED }, fix(FAIRWAY)])
    expect(s.source).toBe('hand')
    expect(markSpot(s)).toEqual(DRAGGED)
  })
})

describe('tapToMarkNearPin: near the pin the player taps the ball', () => {
  const PIN = { lat: 43.8481, lng: -87.7311 }
  // Due north of the pin: 1° of latitude is 6,371,000 m × π/180 = 111,194.93 m.
  // 25 m = 0.00022483° = 27.3 yd (inside 30 yd); 30 m = 0.00026980° = 32.8 yd (outside).
  const IN = { lat: PIN.lat + 25 / 111194.93, lng: PIN.lng }
  const OUT = { lat: PIN.lat + 30 / 111194.93, lng: PIN.lng }
  const base = { shotsThisHole: 2, ballSource: 'gps' as const, ball: IN, pin: PIN }

  it('a GPS ball within 30 yd of the pin, past the first shot: tap', () => {
    expect(tapToMarkNearPin(base)).toBe(true)
  })
  it('beyond 30 yd: Mark at GPS', () => {
    expect(tapToMarkNearPin({ ...base, ball: OUT })).toBe(false)
  })
  it('the hole\'s first shot (a par-3 tee near the pin): Mark at GPS', () => {
    expect(tapToMarkNearPin({ ...base, shotsThisHole: 0 })).toBe(false)
  })
  it('a ball the player placed, or no ball or pin yet: no tap', () => {
    expect(tapToMarkNearPin({ ...base, ballSource: 'hand' })).toBe(false)
    expect(tapToMarkNearPin({ ...base, ball: null })).toBe(false)
    expect(tapToMarkNearPin({ ...base, pin: null })).toBe(false)
  })
})

describe('the step counter tells a short walk on the green from GPS drift (#1123)', () => {
  const PIN = { lat: 43.8481, lng: -87.7311 }
  // Metres due north/east of the pin (1° lat = 111,194.93 m; 1° lng = that × cos(lat)).
  const at = (north: number, east = 0) => ({
    lat: PIN.lat + north / 111194.93,
    lng: PIN.lng + east / (111194.93 * Math.cos((PIN.lat * Math.PI) / 180)),
  })
  const PUTT_1 = at(6) // where the first putt was played from
  const T0 = 1_000_000 // the save's clock
  const ctx = (msAfterSave: number) => ({ now: T0 + msAfterSave, pin: PIN })
  const steps = (total: number, msAfterSave: number): LiveBallEvent => ({ type: 'steps', total, at: T0 + msAfterSave })
  const savedPutt: LiveBallEvent = { type: 'shotSaved', start: PUTT_1, at: T0 }
  const onGreen = (more: LiveBallEvent[] = []) => run([{ type: 'stepsOn' }, fix(PUTT_1), savedPutt, ...more])

  it('standing still, GPS drifts 3 m: Mark waits for a drag, however far GPS moved', () => {
    const s = onGreen([fix(at(6, 3))])
    expect(awaitingNewSpot(s, ctx(STEP_REPORT_LATENCY_MS))).toBe(true)
    expect(markSpot(s, ctx(STEP_REPORT_LATENCY_MS))).toBeNull()
    expect(stepsSayStill(s, ctx(STEP_REPORT_LATENCY_MS))).toBe(true)
  })

  it('steps since the save but GPS still within 1 m: counts as moved once GPS sends a fix after the steps', () => {
    const walked = onGreen([steps(5, 3_000)])
    // No fix since the steps: GPS hasn't caught up yet.
    expect(markSpot(walked, ctx(4_000))).toBeNull()
    const caughtUp = run([fix(at(6.5))], walked)
    expect(markSpot(caughtUp, ctx(4_000))).toEqual(at(6.5))
    // GPS alone (#1108) would have refused a fix 0.5 m from the saved start.
    expect(markSpot(run([fix(PUTT_1), savedPutt, fix(at(6.5))]))).toBeNull()
  })

  it('stood still after walking: Mark uses the average of the fixes since the last step', () => {
    const s = onGreen([steps(5, 2_000), fix(at(3, 1)), fix(at(3, -1)), fix(at(5, 0))])
    const spot = markSpot(s, ctx(20_000))!
    expect(spot.lat).toBeCloseTo(at(11 / 3).lat, 9)
    expect(spot.lng).toBeCloseTo(PIN.lng, 9)
  })

  it('the first step resets the average', () => {
    const s = onGreen([steps(5, 2_000), fix(at(3, 1)), fix(at(3, -1)), steps(7, 9_000), fix(at(2))])
    expect(markSpot(s, ctx(20_000))).toEqual(at(2))
  })

  it('a step count that comes in without a new step leaves the average alone', () => {
    const s = onGreen([steps(5, 2_000), fix(at(3, 1)), steps(5, 6_000), fix(at(3, -1))])
    expect(markSpot(s, ctx(20_000))!.lng).toBeCloseTo(PIN.lng, 9)
  })

  it('no steps yet but within the counter\'s report delay: GPS decides, as #1108', () => {
    const s = onGreen([fix(at(6, 3))])
    expect(markSpot(s, ctx(STEP_REPORT_LATENCY_MS - 1))).toEqual(at(6, 3))
    expect(markSpot(onGreen([fix(at(6, 0.5))]), ctx(STEP_REPORT_LATENCY_MS - 1))).toBeNull()
  })

  it('off the green: unchanged from #1108, steps or not', () => {
    const far = { lat: PIN.lat + 100 / 111194.93, lng: PIN.lng }
    const farter = { lat: PIN.lat + 103 / 111194.93, lng: PIN.lng }
    const s = run([{ type: 'stepsOn' }, fix(far), { type: 'shotSaved', start: far, at: T0 }, fix(farter)])
    expect(markSpot(s, ctx(60_000))).toEqual(farter)
    expect(markSpot(run([steps(5, 1_000)], run([{ type: 'stepsOn' }, fix(far), { type: 'shotSaved', start: far, at: T0 }])), ctx(60_000))).toBeNull()
  })

  it('no step counter (denied, missing, or switched off): unchanged from #1108', () => {
    const none = run([fix(PUTT_1), savedPutt, fix(at(6, 3))])
    expect(markSpot(none, ctx(60_000))).toEqual(at(6, 3))
    const off = onGreen([{ type: 'stepsOff' }, fix(at(6, 3))])
    expect(markSpot(off, ctx(60_000))).toEqual(at(6, 3))
    expect(markSpot(run([fix(PUTT_1), savedPutt, fix(at(6, 0.5))]), ctx(60_000))).toBeNull()
  })

  it('no pin: unchanged from #1108', () => {
    const s = onGreen([fix(at(6, 3))])
    expect(markSpot(s, { now: T0 + 60_000, pin: null })).toEqual(at(6, 3))
  })

  it('a ball the player placed is used as placed, steps or not', () => {
    const s = onGreen([{ type: 'placed', at: at(2) }])
    expect(markSpot(s, ctx(60_000))).toEqual(at(2))
    expect(awaitingNewSpot(s, ctx(60_000))).toBe(false)
  })

  describe('markStartSource: how the start was marked (#1873)', () => {
    it('after a walk, the averaged still fixes', () => {
      const s = onGreen([steps(5, 2_000), fix(at(3, 1)), fix(at(3, -1))])
      expect(markStartSource(s, ctx(20_000))).toBe('still_avg')
    })

    it('no step counter: the one GPS fix Mark uses', () => {
      const s = run([fix(PUTT_1), savedPutt, fix(at(6, 3))])
      expect(markStartSource(s, ctx(60_000))).toBe('gps')
    })

    it('a tap on the map, or a drag', () => {
      expect(markStartSource(onGreen([{ type: 'placed', at: at(2), by: 'tap' }]), ctx(60_000))).toBe('tap')
      expect(markStartSource(onGreen([{ type: 'placed', at: at(2), by: 'drag' }]), ctx(60_000))).toBe('hand')
    })

    it('the latest placement decides: a tap then a drag is by hand', () => {
      const s = onGreen([{ type: 'placed', at: at(2), by: 'tap' }, { type: 'placed', at: at(3), by: 'drag' }])
      expect(markStartSource(s, ctx(60_000))).toBe('hand')
    })

    it('null when Mark has no spot, on the OB replay spot, a placement that didn\'t say how, or the tee before a fix', () => {
      expect(markStartSource(onGreen([fix(at(6, 3))]), ctx(STEP_REPORT_LATENCY_MS))).toBeNull()
      expect(markStartSource(run([fix(TEE), { type: 'obSet', start: TEE }]))).toBeNull()
      expect(markStartSource(onGreen([{ type: 'placed', at: at(2) }]), ctx(60_000))).toBeNull()
      expect(markStartSource(run([{ type: 'teeDefault', tee: TEE }]))).toBeNull()
    })
  })

  it('the counter carries over to the next hole, counting from there', () => {
    const s = run([steps(40, 30_000), { type: 'holeChanged' }], onGreen([steps(12, 5_000)]))
    expect(s.steps).toEqual({ total: 40, atSave: 40 })
  })
})

describe('liveStrokeNumber: the header\'s "Nth shot"', () => {
  it('names the shot the player stands at: the saved one until they walk off', () => {
    // On the tee, nothing marked.
    expect(liveStrokeNumber(0, [], false)).toBe(1)
    // Shot 1 saved, still on the tee: shot 1, not "second".
    expect(liveStrokeNumber(1, [false], true)).toBe(1)
    // Walking to the ball (or marked there, aiming): shot 2.
    expect(liveStrokeNumber(1, [false], false)).toBe(2)
    // Shot 2 saved at the fairway ball: shot 2, not "third".
    expect(liveStrokeNumber(2, [false, false], true)).toBe(2)
  })

  it('counts the OB penalty: after an OB tee shot the replay is stroke 3', () => {
    // Shot 1 flagged OB: the ball sits on the replay spot (not GPS), hitting 3.
    expect(liveStrokeNumber(1, [true], false)).toBe(3)
    // The replay saved, the player still on the tee: stroke 3.
    expect(liveStrokeNumber(2, [true, false], true)).toBe(3)
    // Walked off after the replay: stroke 4.
    expect(liveStrokeNumber(2, [true, false], false)).toBe(4)
  })

  it('counts a saved row without a start', () => {
    expect(liveStrokeNumber(2, [false], true)).toBe(2)
  })
})

describe('standsAtLastStart: the GPS ball is still on the last saved start', () => {
  it('holds within GPS drift of the start and lets go once the player walks off', () => {
    // About 4 yd of drift at the tee.
    const drift = { lat: TEE.lat + 0.00003, lng: TEE.lng + 0.00002 }
    expect(standsAtLastStart('gps', drift, TEE, false)).toBe(true)
    // The fairway, ~170 yd on.
    expect(standsAtLastStart('gps', FAIRWAY, TEE, false)).toBe(false)
  })

  it('on the green the player lets go of the last start after about a yard', () => {
    // 0.000005 deg of latitude = 0.56 m = 0.61 yd: still at the putt's start.
    expect(standsAtLastStart('gps', { lat: GREEN.lat + 0.000005, lng: GREEN.lng }, GREEN, true)).toBe(true)
    // A missed putt, walked 0.000033 deg = 3.67 m = 4.0 yd to the ball: the next putt.
    const ball = { lat: GREEN.lat + 0.000033, lng: GREEN.lng }
    expect(standsAtLastStart('gps', ball, GREEN, true)).toBe(false)
    // The same 4 yd off the green still reads as standing at the start.
    expect(standsAtLastStart('gps', ball, GREEN, false)).toBe(true)
  })

  it('a ball placed by hand or on the OB replay spot is the next shot\'s, as is a hole with no shot', () => {
    expect(standsAtLastStart('hand', TEE, TEE, false)).toBe(false)
    expect(standsAtLastStart('replay', TEE, TEE, false)).toBe(false)
    expect(standsAtLastStart('gps', TEE, null, false)).toBe(false)
    expect(standsAtLastStart('gps', null, TEE, false)).toBe(false)
  })
})

describe('played-hole mode on a revisited hole (#1875)', () => {
  it('opens a finished hole with no shot selected, an unfinished one on its first', () => {
    expect(playedHoleShotIndex(null, true)).toBeNull()
    expect(playedHoleShotIndex(null, false)).toBe(0)
  })

  it('selects the shot the player picks, finished or not', () => {
    expect(playedHoleShotIndex(0, true)).toBe(0)
    expect(playedHoleShotIndex(2, true)).toBe(2)
    expect(playedHoleShotIndex(1, false)).toBe(1)
  })

  it('names no stroke with no shot selected, else the selected one with penalties before it', () => {
    expect(playedHoleStroke(null, [false, false, false])).toBeNull()
    expect(playedHoleStroke(0, [false, false, false])).toBe(1)
    // Shot 1 OB: shot 2 (the replay) is stroke 3; its own OB is not counted yet.
    expect(playedHoleStroke(1, [true, true, false])).toBe(3)
  })
})

describe('startSourceAfterMove: a moved start was placed again (owner 2026-12-18)', () => {
  it('a start dragged after the round says hand, whatever marked it first', () => {
    expect(startSourceAfterMove(FAIRWAY, DRAGGED)).toBe('hand')
    expect(startSourceAfterMove(FAIRWAY, DRAGGED, 'drag')).toBe('hand')
  })

  it('a start moved by a tap on the map says tap', () => {
    expect(startSourceAfterMove(FAIRWAY, DRAGGED, 'tap')).toBe('tap')
  })

  it('an edit that leaves the start alone leaves start_source alone', () => {
    expect(startSourceAfterMove(FAIRWAY, undefined)).toBeUndefined()
    expect(startSourceAfterMove(FAIRWAY, null)).toBeUndefined()
    expect(startSourceAfterMove(FAIRWAY, { ...FAIRWAY })).toBeUndefined()
  })

  it('a start with nothing stored before counts as moved', () => {
    expect(startSourceAfterMove(null, DRAGGED)).toBe('hand')
  })
})

describe('reviewedShotStroke: the review row label (#1910)', () => {
  const rows = [
    { shotResult: 'ob' as const, penalty: false },
    { penalty: true },
    { penalty: false },
  ]
  it('counts each OB and Penalty stroke before the row, not its own', () => {
    expect(rows.map((_, i) => reviewedShotStroke(rows, i))).toEqual([1, 3, 5])
  })
  it('rows with no penalties are numbered 1, 2, 3', () => {
    const clean = rows.map(() => ({ penalty: false }))
    expect(clean.map((_, i) => reviewedShotStroke(clean, i))).toEqual([1, 2, 3])
  })
})

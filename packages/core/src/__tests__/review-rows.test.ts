import { describe, expect, it } from 'vitest'
import { buildInitialRows } from '../round'
import {
  applyReviewRowDelete,
  applyReviewRowEdit,
  firstShotOrReplay,
  holedOutByScore,
  lastRowHoled,
  playedAsReplay,
  reviewNamedScore,
  reviewRowsAfterEdit,
  reviewScoreUnchecked,
  seedReviewTally,
  withReplays,
  type ReviewTally,
  type ReviewTallyRow,
} from '../review-rows'
import { reviewScoreMessage } from '../score-entry'

// OKC tee at 35.4676 / -97.5164. Build markers along a meridian so
// distance math is just yards-of-latitude.
const M_PER_DEG_LAT = 111_320
const YDS_PER_METER = 1.09361
const TEE = { lat: 35.4676, lng: -97.5164 }

function offsetLatYards(yards: number): number {
  return TEE.lat + yards / YDS_PER_METER / M_PER_DEG_LAT
}

const PIN = offsetLatYards(380)

describe('withReplays', () => {
  // Shot 1 from the tee; `firstResult` marks it; shot 2 is played `apart` yd
  // up the hole from the same line; then an approach from 220 yd.
  const hole = (apart: number, firstResult: { ob?: boolean; penalty?: boolean }) =>
    withReplays(
      buildInitialRows(
        [
          TEE,
          { lat: offsetLatYards(apart), lng: TEE.lng },
          { lat: offsetLatYards(220), lng: TEE.lng },
        ],
        4,
        PIN,
        TEE.lng,
      ).map((r, i) =>
        i === 0
          ? {
              ...r,
              ...(firstResult.ob ? { shotResult: 'ob' as const } : {}),
              ...(firstResult.penalty ? { penalty: true } : {}),
            }
          : r,
      ),
    )

  it('a re-tee after OB, 9 yd from the OB spot, keeps the tee lie', () => {
    expect(hole(9, { ob: true }).map((r) => r.lieType)).toEqual(['tee', 'tee', 'rough'])
  })

  it('a re-tee after a water penalty keeps the tee lie', () => {
    expect(hole(0, { penalty: true })[1]!.lieType).toBe('tee')
  })

  it('a shot 11 yd from the OB spot is a drop: its own lie', () => {
    expect(hole(11, { ob: true })[1]!.lieType).toBe('rough')
  })

  it('no OB or penalty: rows unchanged', () => {
    expect(hole(0, {})[1]!.lieType).toBe('rough')
  })

  it('a second OB from the re-tee: the next re-tee is still a tee shot', () => {
    const points = [TEE, TEE, TEE, { lat: offsetLatYards(220), lng: TEE.lng }]
    const rows = buildInitialRows(points, 4, PIN, TEE.lng)
    const out = withReplays(
      rows.map((r, i) => (i < 2 ? { ...r, shotResult: 'ob' as const } : r)),
    )
    expect(out.map((r) => r.lieType)).toEqual(['tee', 'tee', 'tee', 'rough'])
  })

  // #1908: OB off the tee, re-teed from the same spot, 240 yd, then 140 yd in.
  const obHole = (apart: number) =>
    withReplays(
      buildInitialRows(
        [TEE, { lat: offsetLatYards(apart), lng: TEE.lng }, { lat: offsetLatYards(240), lng: TEE.lng }],
        4,
        PIN,
        TEE.lng,
      ).map((r, i) => (i === 0 ? { ...r, shotResult: 'ob' as const } : r)),
    )

  it('the OB shot before its re-tee has no finish and no yardage (#1908)', () => {
    const [ob] = obHole(0)
    expect(ob!.endLat).toBeNull()
    expect(ob!.endLng).toBeNull()
    expect(ob!.distanceYards).toBeNull()
  })

  it("the OB shot takes the re-tee's club, not one guessed from 0 yd (#1908)", () => {
    const [ob, replay] = obHole(0)
    expect(replay!.club).toBe('driver')
    expect(ob!.club).toBe('driver')
  })

  it('a drop 11 yd away: the OB shot keeps its finish and club', () => {
    const [ob, drop] = obHole(11)
    expect(ob!.endLat).toBe(drop!.startLat)
    expect(ob!.distanceYards).toBeCloseTo(11, 0)
  })

  it('the replay keeps its own finish', () => {
    const [, replay] = obHole(0)
    expect(replay!.endLat).toBe(offsetLatYards(240))
    expect(replay!.distanceYards).toBeCloseTo(240, 0)
  })
})

describe('playedAsReplay', () => {
  it.each<[boolean, number, boolean]>([
    [true, 0, true],
    [true, 10, true],
    [true, 10.5, false],
    [false, 0, false],
  ])('penalized %s, %s yd: %s', (penalized, yards, expected) => {
    expect(playedAsReplay(penalized, yards)).toBe(expected)
  })
})

// #1910: the live ruler and the hero read this to open a re-tee as a tee shot.
describe('firstShotOrReplay', () => {
  const at = (yards: number) => ({ lat: offsetLatYards(yards), lng: TEE.lng })

  it('the first shot, with or without a ball', () => {
    expect(firstShotOrReplay([], [], 0, null)).toBe(true)
    expect(firstShotOrReplay([TEE], [false], 0, at(240))).toBe(true)
  })

  it('the next shot from the tee after an OB tee shot is its replay', () => {
    expect(firstShotOrReplay([TEE], [true], 1, at(3))).toBe(true)
  })

  it('the next shot after a tee shot that stayed in is not', () => {
    expect(firstShotOrReplay([TEE], [false], 1, at(3))).toBe(false)
  })

  it('a drop up the hole after an OB is not', () => {
    expect(firstShotOrReplay([TEE], [true], 1, at(11))).toBe(false)
  })

  it('a saved replay, and a replay of a replay (two OBs off the tee)', () => {
    expect(firstShotOrReplay([TEE, at(2)], [true, false], 1, at(240))).toBe(true)
    expect(firstShotOrReplay([TEE, at(2)], [true, true], 2, at(1))).toBe(true)
  })

  it('a replay of the second shot is not a first shot', () => {
    expect(firstShotOrReplay([TEE, at(240)], [false, true], 2, at(241))).toBe(false)
  })

  it('no ball yet for the next shot: not the first', () => {
    expect(firstShotOrReplay([TEE], [true], 1, null)).toBe(false)
  })
})

// End-of-hole review tickers. Each case is worked by hand from the rule: a row
// is one stroke, an OB or a Penalty key adds one stroke to Score and Penalties
// (#839, #1039), a green-lie row is a putt, decrements floor at 0.
const lie = (lieType: ReviewTallyRow['lieType'], flags: Partial<ReviewTallyRow> = {}): ReviewTallyRow => ({
  lieType,
  ...flags,
})
const tally = (score: number, putts: number, penalties: number): ReviewTally => ({
  score,
  putts,
  penalties,
})

describe('seedReviewTally', () => {
  it.each<[string, ReviewTallyRow[], ReviewTally]>([
    ['no shots', [], tally(0, 0, 0)],
    // 4 rows, 2 on the green.
    ['plain hole', [lie('tee'), lie('fairway'), lie('green'), lie('green')], tally(4, 2, 0)],
    // #839: 5 rows + 1 OB = 6; greens 2; penalties 1.
    [
      'OB drive and re-tee',
      [lie('tee', { shotResult: 'ob' }), lie('tee'), lie('fairway'), lie('green'), lie('green')],
      tally(6, 2, 1),
    ],
    // Two OB rows add two strokes: 4 + 2 = 6.
    [
      'two OBs',
      [lie('tee', { shotResult: 'ob' }), lie('tee', { shotResult: 'ob' }), lie('tee'), lie('green')],
      tally(6, 1, 2),
    ],
    // A stored Penalty flag is not seeded (no review opens on one today): 3 rows, 1 putt.
    ['penalty flag at open', [lie('fairway', { penalty: true }), lie('fairway'), lie('green')], tally(3, 1, 0)],
    // A non-OB result is just a struck row.
    ['shank', [lie('tee', { shotResult: 'shank' }), lie('rough'), lie('green')], tally(3, 1, 0)],
    // Finish hole with the ball still out (last row no putt): the rows'
    // strokes, for the player to check (owner, #1909 follow-up).
    ['finished mid-hole', [lie('tee'), lie('fairway')], tally(2, 0, 0)],
    ['finished mid-hole after an OB', [lie('tee', { shotResult: 'ob' }), lie('tee')], tally(3, 0, 1)],
    ['one tee shot', [lie('tee')], tally(1, 0, 0)],
  ])('%s', (_name, rows, expected) => {
    expect(seedReviewTally(rows)).toEqual(expected)
  })
})

describe('lastRowHoled', () => {
  it('a last putt is holed', () => {
    expect(lastRowHoled([lie('tee'), lie('green')])).toBe(true)
  })
  it('a last full shot is not (#1909)', () => {
    expect(lastRowHoled([lie('tee'), lie('fringe')])).toBe(false)
  })
  it('no rows is not', () => {
    expect(lastRowHoled([])).toBe(false)
  })
})

describe('holedOutByScore', () => {
  it.each<[string, ReviewTallyRow[], number, boolean]>([
    ['score = rows', [lie('tee'), lie('fairway'), lie('green')], 3, true],
    // 2 rows on a par 5 and a 6 typed: 4 strokes the rows lack (#1909).
    ['score above rows', [lie('tee'), lie('fairway')], 6, false],
    // A chip-in: the last row isn't a putt, but the score says it went in.
    ['chip-in', [lie('tee'), lie('fairway'), lie('fringe')], 3, true],
    // OB row + penalty row: 3 rows + 2 = 5.
    ['OB and penalty strokes', [lie('tee', { shotResult: 'ob' }), lie('tee', { penalty: true }), lie('green')], 5, true],
    ['no rows', [], 0, false],
  ])('%s', (_name, rows, score, expected) => {
    expect(holedOutByScore(rows, score)).toBe(expected)
  })
})

describe('reviewScoreUnchecked', () => {
  it.each<[string, ReviewTallyRow[], boolean, boolean]>([
    ['last row a putt', [lie('tee'), lie('green')], false, false],
    ['finished mid-hole', [lie('tee'), lie('fairway')], false, true],
    // One Mark on a par 3, then Finish hole: maybe an ace, maybe not.
    ['one tee shot', [lie('tee')], false, true],
    ['score set by hand', [lie('tee'), lie('fairway')], true, false],
    ['no rows', [], false, false],
  ])('%s', (_name, rows, byHand, expected) => {
    expect(reviewScoreUnchecked(rows, byHand)).toBe(expected)
  })
})

describe('reviewNamedScore', () => {
  // #1909: 2 rows on a par 5, the last not a putt: the seeded 2 is no albatross.
  it('names nothing while the score is unchecked', () => {
    const rows = [lie('tee'), lie('fairway')]
    expect(reviewNamedScore(seedReviewTally(rows).score, rows, false)).toBe(0)
  })
  it('one tee shot names no ace until the player sets the score', () => {
    expect(reviewNamedScore(1, [lie('tee')], false)).toBe(0)
    expect(reviewNamedScore(1, [lie('tee')], true)).toBe(1)
  })
  it('a holed hole names its score', () => {
    expect(reviewNamedScore(3, [lie('tee'), lie('fairway'), lie('green')], false)).toBe(3)
  })
  it('a score below the rows is never named (#1897)', () => {
    expect(reviewNamedScore(2, [lie('tee'), lie('fairway'), lie('green')], true)).toBe(0)
  })
})

describe('reviewScoreMessage', () => {
  it('asks for a score when there is none', () => {
    expect(reviewScoreMessage(0, 2)).toBe('Enter your score for this hole.')
  })
  it('a score below the rows says so', () => {
    expect(reviewScoreMessage(1, 2)).toMatch(/can't be lower than 2/)
  })
})

describe('applyReviewRowEdit', () => {
  it.each<[string, ReviewTally, ReviewTallyRow, ReviewTallyRow, ReviewTally]>([
    // #839: OB on = score 4+1, penalties 0+1.
    ['OB on', tally(4, 1, 0), lie('fairway'), lie('fairway', { shotResult: 'ob' }), tally(5, 1, 1)],
    // #839: a seeded OB cleared = score 5-1, penalties 1-1.
    ['OB off', tally(5, 1, 1), lie('fairway', { shotResult: 'ob' }), lie('fairway'), tally(4, 1, 0)],
    ['OB re-picked', tally(5, 1, 1), lie('fairway', { shotResult: 'ob' }), lie('fairway', { shotResult: 'ob' }), tally(5, 1, 1)],
    ['OB to shank', tally(5, 1, 1), lie('fairway', { shotResult: 'ob' }), lie('fairway', { shotResult: 'shank' }), tally(4, 1, 0)],
    ['shank to solid', tally(4, 1, 0), lie('fairway', { shotResult: 'shank' }), lie('fairway', { shotResult: 'solid' }), tally(4, 1, 0)],
    // #1039: the Penalty key is one stroke on Score and Penalties.
    ['penalty on', tally(4, 1, 0), lie('fairway'), lie('fairway', { penalty: true }), tally(5, 1, 1)],
    ['penalty off', tally(5, 1, 1), lie('fairway', { penalty: true }), lie('fairway', { penalty: false }), tally(4, 1, 0)],
    // #1039: Putts follows the lie onto (1+1) and off (1-1) the green.
    ['lie onto the green', tally(4, 1, 0), lie('fringe'), lie('green'), tally(4, 2, 0)],
    ['lie off the green', tally(4, 1, 0), lie('green'), lie('fringe'), tally(4, 0, 0)],
    ['lie fairway to rough', tally(4, 1, 0), lie('fairway'), lie('rough'), tally(4, 1, 0)],
    // OB off (-1) and penalty on (+1) in one edit: 5, 1.
    ['OB swapped for penalty', tally(5, 1, 1), lie('tee', { shotResult: 'ob' }), lie('tee', { penalty: true }), tally(5, 1, 1)],
    // OB and penalty both on (+2): 4+2, 0+2.
    ['OB and penalty on', tally(4, 1, 0), lie('tee'), lie('tee', { shotResult: 'ob', penalty: true }), tally(6, 1, 2)],
    // A hand-set ticker is kept; only the transition moves it: 7+1, 3, 0+1.
    ['hand-set tickers kept', tally(7, 3, 0), lie('rough'), lie('rough', { penalty: true }), tally(8, 3, 1)],
    // Floor at 0, steps in order: OB off 0-1 floors to 0, then penalty on 0+1 = 1.
    ['floor then step', tally(0, 0, 0), lie('tee', { shotResult: 'ob' }), lie('tee', { penalty: true }), tally(1, 0, 1)],
    ['putts floor at 0', tally(3, 0, 0), lie('green'), lie('fringe'), tally(3, 0, 0)],
  ])('%s', (_name, start, before, after, expected) => {
    expect(applyReviewRowEdit(start, before, after)).toEqual(expected)
  })
})

describe('applyReviewRowDelete', () => {
  it.each<[string, ReviewTally, ReviewTallyRow, ReviewTally]>([
    ['plain row', tally(4, 2, 0), lie('fairway'), tally(3, 2, 0)],
    ['putt', tally(4, 2, 0), lie('green'), tally(3, 1, 0)],
    // An OB row is two strokes (#839): 6-2, penalties 1-1.
    ['OB row', tally(6, 2, 1), lie('tee', { shotResult: 'ob' }), tally(4, 2, 0)],
    // A Penalty-key row takes its stroke with it (#1039): 5-2, 1-1.
    ['penalty row', tally(5, 1, 1), lie('fairway', { penalty: true }), tally(3, 1, 0)],
    // OB + penalty on one row: 7-3, 2-2.
    ['OB and penalty row', tally(7, 1, 2), lie('tee', { shotResult: 'ob', penalty: true }), tally(4, 1, 0)],
    ['floor at 0', tally(1, 0, 0), lie('green', { shotResult: 'ob' }), tally(0, 0, 0)],
  ])('%s', (_name, start, row, expected) => {
    expect(applyReviewRowDelete(start, row)).toEqual(expected)
  })
})

describe('reviewRowsAfterEdit', () => {
  // Shot 1 from the tee, shot 2 `apart` yd up the same line, then 220 yd and
  // a putt. buildInitialRows reads shot 2 as rough, not tee (#1098).
  const rows = (apart: number) =>
    buildInitialRows(
      [
        TEE,
        { lat: offsetLatYards(apart), lng: TEE.lng },
        { lat: offsetLatYards(220), lng: TEE.lng },
        { lat: offsetLatYards(379), lng: TEE.lng },
      ],
      4,
      PIN,
      TEE.lng,
    )

  it('starts with shot 2 not on the tee', () => {
    expect(rows(5)[1]!.lieType).not.toBe('tee')
  })

  it('OB set in the review: the re-tee 5 yd away keeps the tee lie (#1098)', () => {
    const before = rows(5)
    const out = reviewRowsAfterEdit(before, 0, { ...before[0]!, shotResult: 'ob' })
    expect(out[0]!.shotResult).toBe('ob')
    expect(out[1]!.lieType).toBe('tee')
    expect(out[2]).toBe(before[2])
  })

  it('OB set in the review: the shot loses its finish, keeps its club (#1908)', () => {
    const before = rows(5)
    const out = reviewRowsAfterEdit(before, 0, { ...before[0]!, club: 'driver', shotResult: 'ob' })
    expect(out[0]!.endLat).toBeNull()
    expect(out[0]!.distanceYards).toBeNull()
    expect(out[0]!.club).toBe('driver')
  })

  it('Penalty set in the review: the replay keeps the lie (#1098)', () => {
    const before = rows(5)
    const out = reviewRowsAfterEdit(before, 0, { ...before[0]!, penalty: true })
    expect(out[1]!.lieType).toBe('tee')
  })

  it('a drop 11 yd away keeps its own lie', () => {
    const before = rows(11)
    const out = reviewRowsAfterEdit(before, 0, { ...before[0]!, shotResult: 'ob' })
    expect(out[1]!.lieType).toBe(before[1]!.lieType)
  })

  it('an edit that does not newly flag the row leaves the next lie alone', () => {
    const ob = rows(5).map((r, i) => (i === 0 ? { ...r, shotResult: 'ob' as const } : r))
    ob[1] = { ...ob[1]!, lieType: 'rough' }
    const out = reviewRowsAfterEdit(ob, 0, { ...ob[0]!, club: '3w' })
    expect(out[0]!.club).toBe('3w')
    expect(out[1]!.lieType).toBe('rough')
  })

  it('the last row flagged OB adds no row and leaves the input untouched', () => {
    const before = rows(5)
    const out = reviewRowsAfterEdit(before, 3, { ...before[3]!, shotResult: 'ob' })
    expect(out).toHaveLength(4)
    expect(out[3]!.shotResult).toBe('ob')
    expect(before[3]!.shotResult).toBeUndefined()
  })
})


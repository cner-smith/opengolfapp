import { describe, expect, it } from 'vitest'
import { resolveHole, type HoleBase, type HoleTeeOverride } from '../hole-tees'
import {
  buildInitialRows,
  inferHoleCount,
  guessHoleCount,
  handicapHoleCount,
  holeCountFromTeePar,
  roundHoleCount,
  inferParFromYards,
  isPuttShot,
  isPuttEntry,
  legacySlopeToAxes,
  obCount,
  playedRowsForDifferential,
  resumeHoleNumber,
  formatHoleList,
  roundHolesPlayed,
  scoredTotals,
  liveCardScore,
  isPartialRound,
  wholeRoundWindow,
  isStaleEmptyRound,
  isFinishedRound,
  partialRoundScore,
  savedPuttFt,
  summarizePuttParts,
  summarizeShotParts,
  summarizeShotStep,
  withReplayLies,
  seedReviewTally,
  applyReviewRowEdit,
  applyReviewRowDelete,
  reviewRowsAfterEdit,
  type PlacedPoint,
  type ReviewTally,
  type ReviewTallyRow,
  type ShotSummaryFields,
} from '../round'
import { decombinedPuttResult } from '../types'

// OKC tee at 35.4676 / -97.5164. Build markers along a meridian so
// distance math is just yards-of-latitude.
const M_PER_DEG_LAT = 111_320
const YDS_PER_METER = 1.09361
const TEE = { lat: 35.4676, lng: -97.5164 }

function offsetLatYards(yards: number): number {
  return TEE.lat + yards / YDS_PER_METER / M_PER_DEG_LAT
}

const PIN = offsetLatYards(380)

describe('buildInitialRows', () => {
  it('produces one row per placed point', () => {
    const points: PlacedPoint[] = [
      { lat: TEE.lat, lng: TEE.lng },
      { lat: offsetLatYards(220), lng: TEE.lng },
      { lat: offsetLatYards(370), lng: TEE.lng },
      { lat: offsetLatYards(379), lng: TEE.lng },
    ]
    const rows = buildInitialRows(points, 4, PIN, TEE.lng)
    expect(rows).toHaveLength(4)
    expect(rows.map((r) => r.shotNumber)).toEqual([1, 2, 3, 4])
  })

  it('row N\'s end coords match point N+1\'s coords', () => {
    const points: PlacedPoint[] = [
      { lat: TEE.lat, lng: TEE.lng },
      { lat: offsetLatYards(220), lng: TEE.lng },
      { lat: offsetLatYards(370), lng: TEE.lng },
    ]
    const rows = buildInitialRows(points, 4, PIN, TEE.lng)
    expect(rows[0]!.endLat).toBe(points[1]!.lat)
    expect(rows[1]!.endLat).toBe(points[2]!.lat)
  })

  it('last row ends at the pin (player holed out)', () => {
    const points: PlacedPoint[] = [
      { lat: TEE.lat, lng: TEE.lng },
      { lat: offsetLatYards(220), lng: TEE.lng },
      { lat: offsetLatYards(370), lng: TEE.lng },
    ]
    const rows = buildInitialRows(points, 4, PIN, TEE.lng)
    const last = rows.at(-1)!
    expect(last.isLastShot).toBe(true)
    expect(last.endLat).toBe(PIN)
    expect(last.endLng).toBe(TEE.lng)
  })

  it('inferred lie + club come through unchanged from inferShot', () => {
    // Tee shot of ~220 yd → driver, lie=tee.
    const points: PlacedPoint[] = [
      { lat: TEE.lat, lng: TEE.lng },
      { lat: offsetLatYards(220), lng: TEE.lng },
    ]
    const rows = buildInitialRows(points, 4, PIN, TEE.lng)
    expect(rows[0]!.lieType).toBe('tee')
    expect(rows[0]!.club).toBe('driver')
  })

  it('last shot starting on the green defaults puttMade=true', () => {
    // 4 markers, last placed ~1 yd from the pin → on-green threshold
    // (15 yd) → final inferred lie is 'green', and the helper marks
    // puttMade so the player just confirms.
    const points: PlacedPoint[] = [
      { lat: TEE.lat, lng: TEE.lng },
      { lat: offsetLatYards(220), lng: TEE.lng },
      { lat: offsetLatYards(370), lng: TEE.lng },
      { lat: offsetLatYards(379), lng: TEE.lng },
    ]
    const rows = buildInitialRows(points, 4, PIN, TEE.lng)
    const last = rows.at(-1)!
    expect(last.lieType).toBe('green')
    expect(last.puttMade).toBe(true)
  })

  it('non-green last shot leaves puttMade undefined and lie=rough', () => {
    // Two-shot hole that "finishes" from the fairway — buildInitialRows
    // assumes a hole-out at the pin, so the final row's lieType comes
    // from inferShot. The penultimate marker is 180 yd from pin →
    // off-green → inferShot returns 'rough'.
    const points: PlacedPoint[] = [
      { lat: TEE.lat, lng: TEE.lng },
      { lat: offsetLatYards(200), lng: TEE.lng },
    ]
    const rows = buildInitialRows(points, 4, PIN, TEE.lng)
    const last = rows.at(-1)!
    expect(last.lieType).toBe('rough')
    expect(last.puttMade).toBeUndefined()
  })

  it('empty input → empty output, does not throw', () => {
    expect(buildInitialRows([], 4, PIN, TEE.lng)).toEqual([])
  })

  it('single-shot hole-out (eagle) — one row, isLast=true, ends at pin', () => {
    const points: PlacedPoint[] = [{ lat: TEE.lat, lng: TEE.lng }]
    const rows = buildInitialRows(points, 4, PIN, TEE.lng)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.isLastShot).toBe(true)
    expect(rows[0]!.endLat).toBe(PIN)
  })
})

describe('withReplayLies', () => {
  // Shot 1 from the tee; `firstResult` marks it; shot 2 is played `apart` yd
  // up the hole from the same line; then an approach from 220 yd.
  const hole = (apart: number, firstResult: { ob?: boolean; penalty?: boolean }) =>
    withReplayLies(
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
    const out = withReplayLies(
      rows.map((r, i) => (i < 2 ? { ...r, shotResult: 'ob' as const } : r)),
    )
    expect(out.map((r) => r.lieType)).toEqual(['tee', 'tee', 'tee', 'rough'])
  })
})

describe('isPuttShot', () => {
  it('green lie is a putt', () => {
    expect(isPuttShot('green')).toBe(true)
  })
  it('putter off the green (Texas wedge) is NOT a putt (#691)', () => {
    expect(isPuttShot('fairway')).toBe(false)
    expect(isPuttShot('fringe')).toBe(false)
  })
  it('near-green chip is NOT a putt', () => {
    expect(isPuttShot('rough')).toBe(false)
  })
  it('sand shot is NOT a putt', () => {
    expect(isPuttShot('sand')).toBe(false)
  })
  it('null/undefined lie is NOT a putt', () => {
    expect(isPuttShot(null)).toBe(false)
    expect(isPuttShot(undefined)).toBe(false)
  })
})

describe('isPuttEntry', () => {
  it('green lie with the putter is a putt', () => {
    expect(isPuttEntry('green', 'putter')).toBe(true)
  })
  it('green lie with a wedge is NOT a putt (on-green chip)', () => {
    expect(isPuttEntry('green', 'lw')).toBe(false)
    expect(isPuttEntry('green', '9i')).toBe(false)
  })
  it('putter off the green (Texas wedge) is NOT a putt', () => {
    expect(isPuttEntry('fringe', 'putter')).toBe(false)
    expect(isPuttEntry('fairway', 'putter')).toBe(false)
  })
  it('null lie or club is NOT a putt', () => {
    expect(isPuttEntry(null, 'putter')).toBe(false)
    expect(isPuttEntry('green', null)).toBe(false)
  })
})

function summaryFields(
  overrides: Partial<ShotSummaryFields> = {},
): ShotSummaryFields {
  return {
    distance_to_target: null,
    shot_result: null,
    start_lat: null,
    start_lng: null,
    putt_distance_ft: null,
    putt_result: null,
    putt_distance_result: null,
    putt_direction_result: null,
    ...overrides,
  }
}

describe('savedPuttFt', () => {
  it('reads putt_distance_ft, then the legacy distance_to_target, else null', () => {
    expect(savedPuttFt({ putt_distance_ft: 12, distance_to_target: 30 })).toBe(12)
    expect(savedPuttFt({ putt_distance_ft: null, distance_to_target: 7 })).toBe(7)
    expect(savedPuttFt({ putt_distance_ft: null, distance_to_target: null })).toBeNull()
    // A saved 0 is a length, not a gap.
    expect(savedPuttFt({ putt_distance_ft: 0, distance_to_target: 9 })).toBe(0)
  })
})

describe('summarizePuttParts', () => {
  it('made putt: distance + Made', () => {
    expect(
      summarizePuttParts(
        summaryFields({ putt_distance_ft: 4, putt_result: 'made' }),
        'yards',
      ),
    ).toEqual(['4 ft', 'Made'])
  })
  it('miss derives axes-first with capitalized labels', () => {
    expect(
      summarizePuttParts(
        summaryFields({
          putt_distance_ft: 12,
          putt_result: 'short',
          putt_distance_result: 'short',
          putt_direction_result: 'left',
        }),
        'yards',
      ),
    ).toEqual(['12 ft', 'Short Left'])
  })
  it('single-axis miss', () => {
    expect(
      summarizePuttParts(
        summaryFields({ putt_distance_ft: 12, putt_direction_result: 'right' }),
        'yards',
      ),
    ).toEqual(['12 ft', 'Right'])
  })
  it('legacy putt_result is the fallback when axes are null', () => {
    expect(
      summarizePuttParts(
        summaryFields({ putt_distance_ft: 8, putt_result: 'missed_left' }),
        'yards',
      ),
    ).toEqual(['8 ft', 'Missed left'])
  })
  it('meters mode is unit-aware', () => {
    expect(
      summarizePuttParts(
        summaryFields({ putt_distance_ft: 12, putt_result: 'made' }),
        'meters',
      ),
    ).toEqual(['3.7 m', 'Made'])
  })
  it('falls back to distance_to_target for feet', () => {
    expect(
      summarizePuttParts(
        summaryFields({ distance_to_target: 6, putt_result: 'made' }),
        'yards',
      ),
    ).toEqual(['6 ft', 'Made'])
  })
  it('no signal → empty parts', () => {
    expect(summarizePuttParts(summaryFields(), 'yards')).toEqual([])
  })
})

describe('summarizeShotParts', () => {
  it('distance + full result label', () => {
    expect(
      summarizeShotParts(
        summaryFields({ distance_to_target: 152, shot_result: 'solid' }),
        null,
        'yards',
      ),
    ).toEqual(['152 yd', 'Solid'])
  })
  it('full label set (not abbreviated)', () => {
    expect(
      summarizeShotParts(
        summaryFields({ distance_to_target: 152, shot_result: 'push_right' }),
        null,
        'yards',
      ),
    ).toEqual(['152 yd', 'Push right'])
  })
  it('haversines to the next shot start when distance_to_target is null', () => {
    const parts = summarizeShotParts(
      summaryFields({ start_lat: 35.0, start_lng: -97.0 }),
      summaryFields({ start_lat: 35.001, start_lng: -97.0 }),
      'yards',
    )
    // ~0.001° latitude ≈ 111 m ≈ 122 yd
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatch(/^12[0-3] yd$/)
  })
  it('no signal → empty parts', () => {
    expect(summarizeShotParts(summaryFields(), null, 'yards')).toEqual([])
  })
  it('axes win over the legacy value, in contact · shape · start order', () => {
    expect(
      summarizeShotParts(
        summaryFields({ distance_to_target: 150, shot_result: 'thin', contact: 'thin', shape: 'draw', start_line: 'push' }),
        null,
        'yards',
      ),
    ).toEqual(['150 yd', 'Thin · Draw · Push'])
    // A shape alone has no legacy value but still shows.
    expect(summarizeShotParts(summaryFields({ shape: 'fade' }), null, 'yards')).toEqual(['Fade'])
  })
})

describe('decombinedPuttResult', () => {
  // Inverse of combinedPuttResult — produces a human label from the
  // two miss axes. All four combos pinned because the shape has been
  // re-touched twice and we don't want it to regress.
  it('distance only — short', () => {
    expect(decombinedPuttResult('short', null)).toBe('Short')
  })

  it('distance only — long', () => {
    expect(decombinedPuttResult('long', null)).toBe('Long')
  })

  it('direction only — left', () => {
    expect(decombinedPuttResult(null, 'left')).toBe('Missed left')
  })

  it('direction only — right', () => {
    expect(decombinedPuttResult(null, 'right')).toBe('Missed right')
  })

  it('both axes — comma-joined', () => {
    expect(decombinedPuttResult('short', 'left')).toBe('Short, Missed left')
    expect(decombinedPuttResult('long', 'right')).toBe('Long, Missed right')
  })

  it('both null — empty string', () => {
    expect(decombinedPuttResult(null, null)).toBe('')
  })
})

describe('legacySlopeToAxes', () => {
  // Single-axis lie_slope was split into forward + side. This helper
  // routes legacy values to whichever axis they came from so post-split
  // editors can still display pre-split rows.
  it('uphill / level / downhill go to the forward axis', () => {
    expect(legacySlopeToAxes('uphill')).toEqual({ forward: 'uphill' })
    expect(legacySlopeToAxes('level')).toEqual({ forward: 'level' })
    expect(legacySlopeToAxes('downhill')).toEqual({ forward: 'downhill' })
  })

  it('ball_above / ball_below go to the side axis', () => {
    expect(legacySlopeToAxes('ball_above')).toEqual({ side: 'ball_above' })
    expect(legacySlopeToAxes('ball_below')).toEqual({ side: 'ball_below' })
  })

  it('null input returns empty object (no axes set)', () => {
    expect(legacySlopeToAxes(null)).toEqual({})
  })

  it('never returns both forward and side — single legacy axis only', () => {
    for (const legacy of ['uphill', 'level', 'downhill', 'ball_above', 'ball_below'] as const) {
      const out = legacySlopeToAxes(legacy)
      const hasBoth = out.forward !== undefined && out.side !== undefined
      expect(hasBoth).toBe(false)
    }
  })
})

describe('inferParFromYards', () => {
  it('buckets by length, with the boundaries on par 4', () => {
    expect(inferParFromYards(176)).toBe(3)
    expect(inferParFromYards(249)).toBe(3)
    expect(inferParFromYards(250)).toBe(4)
    expect(inferParFromYards(470)).toBe(4)
    expect(inferParFromYards(471)).toBe(5)
  })
  it('falls back to 4 with no usable length', () => {
    expect(inferParFromYards(null)).toBe(4)
    expect(inferParFromYards(0)).toBe(4)
  })
})

describe('inferHoleCount', () => {
  it('empty (unmapped course) defaults to 18', () => {
    expect(inferHoleCount([])).toBe(18)
  })

  it('contiguous 1–9 → 9', () => {
    expect(inferHoleCount([1, 2, 3, 4, 5, 6, 7, 8, 9])).toBe(9)
  })

  it('contiguous 1–18 → 18', () => {
    expect(inferHoleCount(Array.from({ length: 18 }, (_, i) => i + 1))).toBe(18)
  })

  it('partial 18 missing trailing holes (1–14) → 18 by max', () => {
    expect(inferHoleCount(Array.from({ length: 14 }, (_, i) => i + 1))).toBe(18)
  })

  it('interior gaps keyed on max, not count (1–4, 7–18) → 18', () => {
    expect(inferHoleCount([1, 2, 3, 4, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18])).toBe(18)
  })

  it('back-nine-only mapping (10–18) → 18', () => {
    expect(inferHoleCount([10, 11, 12, 13, 14, 15, 16, 17, 18])).toBe(18)
  })

  it('sparse sub-9 mapping (1–5) → 9', () => {
    expect(inferHoleCount([1, 2, 3, 4, 5])).toBe(9)
  })

  it('a single mapped hole 10 already implies 18', () => {
    expect(inferHoleCount([10])).toBe(18)
  })
})

describe('roundHoleCount (#727)', () => {
  it('the count stored at creation wins over the fallback', () => {
    expect(roundHoleCount(9, 18)).toBe(9)
    expect(roundHoleCount(18, 9)).toBe(18)
  })

  it('any whole count from 1 to 18 is kept: a 6-hole course plays 6', () => {
    expect(roundHoleCount(6, 9)).toBe(6)
    expect(roundHoleCount(1, 9)).toBe(1)
    expect(roundHoleCount(18, 9)).toBe(18)
  })

  it('a round from before the column (null), or a value out of range, keeps the fallback', () => {
    expect(roundHoleCount(null, 9)).toBe(9)
    expect(roundHoleCount(undefined, 18)).toBe(18)
    expect(roundHoleCount(0, 18)).toBe(18)
    expect(roundHoleCount(19, 9)).toBe(9)
    expect(roundHoleCount(6.5, 18)).toBe(18)
  })
})

describe('guessHoleCount (#727)', () => {
  it('a hole past 9 on file means 18, whatever the tee says', () => {
    expect(guessHoleCount(36, Array.from({ length: 18 }, (_, i) => i + 1))).toBe(18)
    expect(guessHoleCount(null, [10])).toBe(18)
  })

  it('otherwise a tee par settles it over the holes on file', () => {
    expect(guessHoleCount(36, [])).toBe(9)
    expect(guessHoleCount(72, [1, 2, 3])).toBe(18)
  })

  it('with no tee par, the holes on file: none past 9 reads as 9, none at all as 18', () => {
    expect(guessHoleCount(null, [1, 2, 3, 4, 5, 6])).toBe(9)
    expect(guessHoleCount(null, [1, 10])).toBe(18)
    expect(guessHoleCount(undefined, [])).toBe(18)
  })
})

describe('handicapHoleCount (#727)', () => {
  const nine = Array.from({ length: 9 }, (_, i) => i + 1)
  const eighteen = Array.from({ length: 18 }, (_, i) => i + 1)

  it('a 9 or 18 that matches the course counts', () => {
    expect(handicapHoleCount(9, nine)).toBe(9)
    expect(handicapHoleCount(18, eighteen)).toBe(18)
  })

  it('a 6-hole round gets no differential', () => {
    expect(handicapHoleCount(6, [1, 2, 3, 4, 5, 6])).toBeNull()
    expect(handicapHoleCount(12, eighteen)).toBeNull()
  })

  it('a 9 played on an 18-hole course gets none: the rating is for 18', () => {
    expect(handicapHoleCount(9, eighteen)).toBeNull()
  })

  it('a round from before the column uses the course count, as before', () => {
    expect(handicapHoleCount(null, nine)).toBe(9)
    expect(handicapHoleCount(null, eighteen)).toBe(18)
    expect(handicapHoleCount(null, [])).toBe(18)
  })
})

describe('holeCountFromTeePar', () => {
  it('a total par of 36 or less is a 9-hole card', () => {
    expect(holeCountFromTeePar(36)).toBe(9)
    expect(holeCountFromTeePar(34)).toBe(9)
  })

  it('more than 36 is 18', () => {
    expect(holeCountFromTeePar(37)).toBe(18)
    expect(holeCountFromTeePar(72)).toBe(18)
  })

  it('no tee par (no course_tees row) reads as 18', () => {
    expect(holeCountFromTeePar(null)).toBe(18)
    expect(holeCountFromTeePar(undefined)).toBe(18)
  })
})

describe('isStaleEmptyRound', () => {
  const now = Date.parse('2026-10-07T12:00:00Z')
  const created = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString()

  it('hides a round older than a day with only 0-score placeholder rows', () => {
    expect(isStaleEmptyRound({ created_at: created(25), hole_scores: [{ score: 0 }, { score: null }] }, now)).toBe(true)
  })

  it('hides a round older than a day with no hole rows at all', () => {
    expect(isStaleEmptyRound({ created_at: created(48), hole_scores: [] }, now)).toBe(true)
    expect(isStaleEmptyRound({ created_at: created(48), hole_scores: null }, now)).toBe(true)
  })

  it('keeps an empty round started within the last day', () => {
    expect(isStaleEmptyRound({ created_at: created(23), hole_scores: [{ score: 0 }] }, now)).toBe(false)
  })

  it('keeps an old round with one scored hole', () => {
    expect(isStaleEmptyRound({ created_at: created(500), hole_scores: [{ score: 0 }, { score: 5 }] }, now)).toBe(false)
  })
})

describe('roundHolesPlayed / isPartialRound', () => {
  const rows = (scores: number[]) =>
    scores.map((score, i) => ({ score, holes: { number: i + 1 } }))

  it('an 18 ended after 6 (mobile pre-created rows) is partial', () => {
    const hs = rows([...Array(6).fill(5), ...Array(12).fill(0)])
    expect(roundHolesPlayed(hs)).toEqual({ played: 6, of: 18 })
    expect(isPartialRound(hs)).toBe(true)
  })

  it('a full 9 (web rows for holes 1-9 only) is not partial', () => {
    expect(isPartialRound(rows(Array(9).fill(4)))).toBe(false)
  })

  it('web rows for holes 1-12 all scored is a partial 18', () => {
    expect(roundHolesPlayed(rows(Array(12).fill(4)))).toEqual({ played: 12, of: 18 })
  })

  it('a 6-hole round played through is whole against its stored count (#727)', () => {
    const six = rows(Array(6).fill(4))
    expect(roundHolesPlayed(six, 6)).toEqual({ played: 6, of: 6 })
    expect(isPartialRound(six, 6)).toBe(false)
    expect(partialRoundScore({ hole_scores: six, hole_count: 6 })).toBeNull()
    expect(isPartialRound(rows(Array(12).fill(4)), 12)).toBe(false)
  })

  it('a stored 18 ended after 9 is partial, though only 9 rows exist (#727)', () => {
    expect(roundHolesPlayed(rows(Array(9).fill(4)), 18)).toEqual({ played: 9, of: 18 })
  })

  it('wholeRoundWindow counts a played-through 6 as whole', () => {
    const six = { hole_count: 6, hole_scores: rows(Array(6).fill(4)) }
    const partial = { hole_count: 18, hole_scores: rows(Array(9).fill(4)) }
    expect(wholeRoundWindow([partial, six, partial], 1)).toEqual([partial, six])
  })

  it('partialRoundScore sums only the holes played, never a whole-round total', () => {
    const six = rows([...Array(6).fill(5), ...Array(12).fill(0)])
    expect(partialRoundScore({ hole_scores: six })).toEqual({ strokes: 30, thru: 6, ended: false, note: 'in progress' })
    expect(partialRoundScore({ hole_scores: rows(Array(18).fill(4)) })).toBeNull()
  })

  it('partialRoundScore says where an Ended round stopped', () => {
    const two = rows([4, 5, ...Array(16).fill(0)])
    expect(partialRoundScore({ hole_scores: two, completed_at: '2026-11-30T18:00:00Z' })).toEqual({
      strokes: 9,
      thru: 2,
      ended: true,
      note: 'ended after 2',
    })
  })

  it('partialRoundScore gives 0 strokes when nothing is scored yet', () => {
    expect(partialRoundScore({ hole_scores: rows(Array(18).fill(0)) })).toMatchObject({ strokes: 0, thru: 0 })
  })

  it('no rows (bare total) counts as whole', () => {
    expect(roundHolesPlayed([])).toBeNull()
    expect(isPartialRound(undefined)).toBe(false)
  })
})

describe('playedRowsForDifferential', () => {
  const rows = (scores: number[]) => scores.map((score) => ({ score }))

  it('returns the played rows when they cover every hole', () => {
    expect(playedRowsForDifferential(rows([4, 5, 3]), 3)).toEqual(
      rows([4, 5, 3]),
    )
  })

  it('null when any hole is unplayed — score-0 sentinel rows (mobile pre-creation)', () => {
    expect(playedRowsForDifferential(rows([4, 0, 3]), 3)).toBeNull()
  })

  it('null on a partial round — fewer scored rows than holes (web lazy creation)', () => {
    expect(playedRowsForDifferential(rows([4, 5]), 3)).toBeNull()
  })

  it('null on an early-ended 18 — 9 played of 18 pre-created rows', () => {
    expect(
      playedRowsForDifferential(rows([...Array(9).fill(4), ...Array(9).fill(0)]), 18),
    ).toBeNull()
  })

  it('sentinel rows are excluded from the returned set, not just tolerated', () => {
    expect(playedRowsForDifferential(rows([4, 5, 3, 0]), 3)).toEqual(
      rows([4, 5, 3]),
    )
  })
})

describe('obCount', () => {
  it('counts rows, not booleans — two OBs on a hole is 2', () => {
    expect(obCount([{ ob: true }, { ob: false }, { ob: true }])).toBe(2)
  })
  it('counts a ReviewedShotRow-shaped row, which has no ob field', () => {
    expect(obCount([{ shotResult: 'ob' }, { shotResult: 'solid' }])).toBe(1)
  })
  it('does not double-count a row carrying both representations', () => {
    expect(obCount([{ ob: true, shotResult: 'ob' }])).toBe(1)
  })
  it('treats null and undefined as not-OB', () => {
    expect(obCount([{ ob: null }, { ob: undefined }, {}])).toBe(0)
  })
  it('is 0 for an empty hole', () => {
    expect(obCount([])).toBe(0)
  })
})

describe('resumeHoleNumber', () => {
  it('a 6-hole round finished on 6 resumes on 6, not 7 (#727)', () => {
    const r = [1, 2, 3, 4, 5, 6].map((number) => ({ number, score: 4, finished_at: '2026-10-29T00:00:00Z' }))
    expect(resumeHoleNumber(r, 6)).toBe(6)
    expect(resumeHoleNumber(r)).toBe(7)
  })

  const row = (number: number, score: number, finished = false) => ({
    number,
    score,
    finished_at: finished ? '2026-09-24T12:00:00Z' : null,
  })
  const played = (n: number) => Array.from({ length: n }, (_, i) => row(i + 1, 4, true))
  const unplayed = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => row(from + i, 0))

  it('fresh round → hole 1', () => {
    expect(resumeHoleNumber(unplayed(1, 18))).toBe(1)
  })

  it('mid-hole (running score, not finished) → stays on that hole (#902)', () => {
    expect(resumeHoleNumber([...played(3), row(4, 1), ...unplayed(5, 18)])).toBe(4)
  })

  it('last hole finished, next not started → the next hole', () => {
    expect(resumeHoleNumber([...played(4), ...unplayed(5, 18)])).toBe(5)
  })

  it('a walked (empty) hole that was finished still advances', () => {
    expect(resumeHoleNumber([...played(4), row(5, 0, true), ...unplayed(6, 18)])).toBe(6)
  })

  it('rows from before finished_at existed → last hole with shots', () => {
    const legacy = [1, 2, 3, 4].map((n) => row(n, 4))
    expect(resumeHoleNumber([...legacy, ...unplayed(5, 18)])).toBe(4)
  })

  it('clamps to the round length, not a phantom hole 10', () => {
    expect(resumeHoleNumber(played(9))).toBe(9)
  })
})

describe('formatHoleList', () => {
  it('collapses consecutive runs', () => {
    expect(formatHoleList([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17])).toBe('3–17')
  })
  it('joins separate holes with "and"', () => {
    expect(formatHoleList([3, 7])).toBe('3 and 7')
  })
  it('mixes runs and singles', () => {
    expect(formatHoleList([1, 3, 4, 5, 9])).toBe('1, 3–5 and 9')
  })
  it('single hole / empty', () => {
    expect(formatHoleList([5])).toBe('5')
    expect(formatHoleList([])).toBe('')
  })
})

describe('isFinishedRound', () => {
  it('counts a round marked complete, even with no score', () => {
    expect(isFinishedRound({ completed_at: '2026-10-01T18:00:00Z', total_score: null })).toBe(true)
  })
  it('counts a scored round with no completed_at (imported / pre-0029)', () => {
    expect(isFinishedRound({ completed_at: null, total_score: 88 })).toBe(true)
  })
  it('does not count an open round or the past-round 0 sentinel', () => {
    expect(isFinishedRound({ completed_at: null, total_score: null })).toBe(false)
    expect(isFinishedRound({ completed_at: null, total_score: 0 })).toBe(false)
  })
})

describe('summarizeShotStep', () => {
  const step = (o: Record<string, unknown>) => ({ ...summaryFields(), club: null, lie_type: null, ...o })
  it('club · lie · yards to the pin · result', () => {
    expect(
      summarizeShotStep(step({ club: 'pw', lie_type: 'fairway', distance_to_target: 132, shot_result: 'push_right' }), null, 'yards'),
    ).toEqual(['pw', 'fairway', '132 yd to the pin', 'Push right'])
  })
  it('a putt reads Putt · feet · result', () => {
    expect(summarizeShotStep(step({ lie_type: 'green', putt_distance_ft: 12, putt_result: 'made' }), null, 'yards')).toEqual([
      'Putt',
      '12 ft',
      'Made',
    ])
  })
  it('a yardage to the next shot does not say "to the pin"', () => {
    const parts = summarizeShotStep(step({ start_lat: 35.0, start_lng: -97.0 }), summaryFields({ start_lat: 35.001, start_lng: -97.0 }), 'yards')
    expect(parts[0]).toMatch(/^12[0-3] yd$/)
  })
})

describe('wholeRoundWindow', () => {
  const card = (scores: number[]) => scores.map((score, i) => ({ score, holes: { number: i + 1 } }))
  const whole = (id: string) => ({ id, hole_scores: card(Array(18).fill(4)) })
  const partial = (id: string) => ({ id, hole_scores: card([...Array(6).fill(5), ...Array(12).fill(0)]) })

  it('runs back to the n-th whole round, keeping partials inside the span', () => {
    const rs = [whole('a'), partial('p1'), whole('b'), partial('p2'), whole('c'), whole('d')]
    expect(wholeRoundWindow(rs, 2).map((r) => r.id)).toEqual(['a', 'p1', 'b'])
    expect(wholeRoundWindow(rs, 3).map((r) => r.id)).toEqual(['a', 'p1', 'b', 'p2', 'c'])
  })

  it('returns everything when there are fewer than n whole rounds', () => {
    expect(wholeRoundWindow([partial('p'), whole('a')], 5).map((r) => r.id)).toEqual(['p', 'a'])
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
  ])('%s', (_name, rows, expected) => {
    expect(seedReviewTally(rows)).toEqual(expected)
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

describe('scoredTotals', () => {
  const base = (par: number): HoleBase => ({ par, yards: null, stroke_index: null, tee_lat: null, tee_lng: null })
  const tee = (par: number | null): HoleTeeOverride => ({ par, yards: null, stroke_index: null, tee_lat: null, tee_lng: null })

  it('is all zeros with nothing played', () => {
    expect(scoredTotals([])).toEqual({ score: 0, par: 0, toPar: 0, holesPlayed: 0 })
  })

  it('counts only the holes played on a partial round, not the whole course par', () => {
    // 18 holes, played 1-3 only: score 5+6+3 = 14, par 4+5+3 = 12, +2.
    // (The old share cards took 14 against all 18 pars, 4·16+5+3 = 72: −58.)
    const pars = [4, 5, 3, ...Array(15).fill(4)]
    const scores = [5, 6, 3, ...Array(15).fill(0)]
    const holes = pars.map((par, i) => ({ score: scores[i], par }))
    expect(scoredTotals(holes)).toEqual({ score: 14, par: 12, toPar: 2, holesPlayed: 3 })
  })

  it('skips unplayed holes, whether their score is 0, null or missing', () => {
    // Only the first: 5 on a par 4 = +1.
    const holes = [
      { score: 5, par: 4 },
      { score: 0, par: 4 },
      { score: null, par: 3 },
      { score: undefined, par: 5 },
    ]
    expect(scoredTotals(holes)).toEqual({ score: 5, par: 4, toPar: 1, holesPlayed: 1 })
  })

  it('sums a 9-hole round', () => {
    // Pars 4+4+3+5+4+4+3+5+4 = 36; scores 5+4+3+6+4+5+3+5+4 = 39; +3.
    const pars = [4, 4, 3, 5, 4, 4, 3, 5, 4]
    const scores = [5, 4, 3, 6, 4, 5, 3, 5, 4]
    const holes = pars.map((par, i) => ({ score: scores[i], par }))
    expect(scoredTotals(holes)).toEqual({ score: 39, par: 36, toPar: 3, holesPlayed: 9 })
  })

  it('goes under par', () => {
    // 3 on a par 5 + 3 on a par 4 = 6 against 9: −3.
    expect(scoredTotals([{ score: 3, par: 5 }, { score: 3, par: 4 }]).toPar).toBe(-3)
  })

  it('takes par from the round override, then the tee played, then the course hole', () => {
    // Hole 1: course 4, tee 5, round override 3 → par 3; scored 4 → +1.
    // Hole 2: course 4, tee 5, no override → par 5; scored 5 → E.
    // Hole 3: course 4, tee row with no par → falls to the course's 4; scored 6 → +2.
    // Hole 4: course 3, no tee row → 3; scored 3 → E.
    // Score 4+5+6+3 = 18, par 3+5+4+3 = 15, +3.
    const holes = [
      { score: 4, par: resolveHole(base(4), tee(5), { par: 3 }).par },
      { score: 5, par: resolveHole(base(4), tee(5), { par: null }).par },
      { score: 6, par: resolveHole(base(4), tee(null), {}).par },
      { score: 3, par: resolveHole(base(3), null).par },
    ]
    expect(scoredTotals(holes)).toEqual({ score: 18, par: 15, toPar: 3, holesPlayed: 4 })
  })
})

describe('liveCardScore', () => {
  it('counts a finished hole', () => {
    expect(liveCardScore({ score: 5, finished_at: '2026-12-14T10:00:00Z' })).toEqual({ score: 5, running: null })
  })
  it('holds an unfinished hole as a running count, whichever hole is being played', () => {
    // #1806: hole 3 left after its tee shot read as score 1, "4 under so far".
    expect(liveCardScore({ score: 1, finished_at: null })).toEqual({ score: null, running: 1 })
  })
  it('shows nothing for an unplayed or missing row', () => {
    expect(liveCardScore({ score: 0, finished_at: null })).toEqual({ score: null, running: null })
    expect(liveCardScore({ score: null, finished_at: null })).toEqual({ score: null, running: null })
    expect(liveCardScore(undefined)).toEqual({ score: null, running: null })
  })
})

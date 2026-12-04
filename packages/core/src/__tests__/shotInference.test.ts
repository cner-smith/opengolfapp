import { describe, expect, it } from 'vitest'
import { inferShot, placedStartIsPutt, type PlacedShot } from '../shotInference'
import { getShotCategory } from '../sg-calculator'

// Synthetic OKC-area coords with clean 1° latitude → 121,830 yd math.
// offsetLat shifts a base latitude north by N yards using the
// canonical 111,320 m / 1.09361 yd / m factor.
const M_PER_DEG_LAT = 111_320
const YDS_PER_METER = 1.09361
const TEE = { lat: 35.4676, lng: -97.5164 }

function offsetLatYards(lat: number, yards: number): number {
  return lat + yards / YDS_PER_METER / M_PER_DEG_LAT
}

function placedShot(opts: Partial<PlacedShot>): PlacedShot {
  return {
    shotNumber: opts.shotNumber ?? 1,
    startLat: opts.startLat ?? TEE.lat,
    startLng: opts.startLng ?? TEE.lng,
    endLat: opts.endLat ?? TEE.lat,
    endLng: opts.endLng ?? TEE.lng,
    pinLat: opts.pinLat ?? offsetLatYards(TEE.lat, 380),
    pinLng: opts.pinLng ?? TEE.lng,
    totalShotsOnHole: opts.totalShotsOnHole ?? 4,
    par: opts.par ?? 4,
    userBag: opts.userBag,
  }
}

describe('inferShot — club selection', () => {
  it('280 yd tee shot on a par 4 picks driver', () => {
    const result = inferShot(
      placedShot({
        shotNumber: 1,
        endLat: offsetLatYards(TEE.lat, 280),
        par: 4,
      }),
    )
    expect(result.suggestedClub).toBe('driver')
  })

  it('150 yd approach picks a mid-iron (6i per the table)', () => {
    const start = offsetLatYards(TEE.lat, 220)
    const end = offsetLatYards(TEE.lat, 370) // 150 yd farther
    const result = inferShot(
      placedShot({
        shotNumber: 2,
        startLat: start,
        endLat: end,
        totalShotsOnHole: 4,
        par: 4,
        pinLat: offsetLatYards(TEE.lat, 380),
      }),
    )
    expect(result.suggestedClub).toBe('6i')
  })

  it('~8 yd chip picks the lob wedge', () => {
    const start = offsetLatYards(TEE.lat, 360)
    const end = offsetLatYards(TEE.lat, 368)
    const result = inferShot(
      placedShot({
        shotNumber: 3,
        startLat: start,
        endLat: end,
        totalShotsOnHole: 4,
        par: 4,
        pinLat: offsetLatYards(TEE.lat, 380),
      }),
    )
    expect(result.suggestedClub).toBe('lw')
  })

  it('5 ft putt (start on green) picks putter', () => {
    const pin = offsetLatYards(TEE.lat, 380)
    // 5 ft = ~1.67 yd from pin → on-green threshold is 15 yd.
    const start = offsetLatYards(TEE.lat, 380 - 1.67)
    const result = inferShot(
      placedShot({
        shotNumber: 4,
        startLat: start,
        endLat: pin,
        pinLat: pin,
        totalShotsOnHole: 4,
        par: 4,
      }),
    )
    expect(result.suggestedLieType).toBe('green')
    expect(result.suggestedClub).toBe('putter')
  })

  it('190 yd tee shot on a par 4 picks 3-wood (180-200 yd bucket)', () => {
    // clubForTeeShot: ≥200 driver, ≥180 3w. 190 falls into 3w.
    const result = inferShot(
      placedShot({
        shotNumber: 1,
        endLat: offsetLatYards(TEE.lat, 190),
        par: 4,
      }),
    )
    expect(result.suggestedClub).toBe('3w')
  })

  it('220 yd shot on a par 4 picks driver (boundary >= 200)', () => {
    const result = inferShot(
      placedShot({
        shotNumber: 1,
        endLat: offsetLatYards(TEE.lat, 220),
        par: 4,
      }),
    )
    expect(result.suggestedClub).toBe('driver')
  })

  it('par-3 tee shot uses iron table not tee-shot table', () => {
    // 175 yd par-3 tee → general iron table (≥165 → 4i). Picked 175
    // — well inside the bucket — so the test isn't sensitive to the
    // ~0.1 % drift between flat-earth and haversine at this latitude.
    const result = inferShot(
      placedShot({
        shotNumber: 1,
        endLat: offsetLatYards(TEE.lat, 175),
        par: 3,
        pinLat: offsetLatYards(TEE.lat, 175),
      }),
    )
    expect(result.suggestedClub).toBe('4i')
  })
})

describe('inferShot — confidence rating', () => {
  it('tee shots are always high confidence', () => {
    const result = inferShot(
      placedShot({
        shotNumber: 1,
        endLat: offsetLatYards(TEE.lat, 250),
      }),
    )
    expect(result.confidence).toBe('high')
  })

  it('shots starting on the green are high confidence (a putt)', () => {
    const pin = offsetLatYards(TEE.lat, 380)
    const start = offsetLatYards(TEE.lat, 379)
    const result = inferShot(
      placedShot({
        shotNumber: 4,
        startLat: start,
        endLat: pin,
        pinLat: pin,
        totalShotsOnHole: 4,
      }),
    )
    expect(result.confidence).toBe('high')
  })

  it('mid-iron approaches (100–200 yd) are medium confidence', () => {
    const start = offsetLatYards(TEE.lat, 220)
    const end = offsetLatYards(TEE.lat, 370)
    const result = inferShot(
      placedShot({
        shotNumber: 2,
        startLat: start,
        endLat: end,
        totalShotsOnHole: 4,
        pinLat: offsetLatYards(TEE.lat, 380),
      }),
    )
    expect(result.confidence).toBe('medium')
  })

  it('partial wedges and very long shots flag as low confidence', () => {
    // 60 yd shot, not on green start, par 4.
    const start = offsetLatYards(TEE.lat, 290)
    const end = offsetLatYards(TEE.lat, 350)
    const result = inferShot(
      placedShot({
        shotNumber: 3,
        startLat: start,
        endLat: end,
        totalShotsOnHole: 4,
        pinLat: offsetLatYards(TEE.lat, 380),
      }),
    )
    expect(result.confidence).toBe('low')
  })
})

describe('getShotCategory', () => {
  // Categorizes for the SG engine — return values are the snake_case
  // canonical set: 'off_tee' | 'approach' | 'around_green' | 'putting'.

  it('shots with lieType=green are putts regardless of distance', () => {
    expect(
      getShotCategory({ lieType: 'green', distanceToTarget: undefined }, 4, 3),
    ).toBe('putting')
  })

  it('par 4 shot 1 with lieType=tee → off_tee', () => {
    expect(
      getShotCategory({ lieType: 'tee', distanceToTarget: 380 }, 4, 1),
    ).toBe('off_tee')
  })

  it('par 5 shot 1 → off_tee', () => {
    expect(
      getShotCategory({ lieType: 'tee', distanceToTarget: 540 }, 5, 1),
    ).toBe('off_tee')
  })

  it('par 3 shot 1 is approach not off_tee (per definition)', () => {
    // Off-tee category is reserved for par 4/5 — par 3 tee shots count
    // as approach in SG analysis.
    expect(
      getShotCategory({ lieType: 'tee', distanceToTarget: 150 }, 3, 1),
    ).toBe('approach')
  })

  it('shots inside 30 yd of pin → around_green', () => {
    expect(
      getShotCategory({ lieType: 'rough', distanceToTarget: 25 }, 4, 3),
    ).toBe('around_green')
  })

  it('30 yd is the boundary — exactly 30 is around_green', () => {
    expect(
      getShotCategory({ lieType: 'fringe', distanceToTarget: 30 }, 4, 3),
    ).toBe('around_green')
  })

  it('31 yd flips to approach', () => {
    expect(
      getShotCategory({ lieType: 'rough', distanceToTarget: 31 }, 4, 3),
    ).toBe('approach')
  })

  it('par 4 shot 2 from fairway → approach', () => {
    expect(
      getShotCategory({ lieType: 'fairway', distanceToTarget: 150 }, 4, 2),
    ).toBe('approach')
  })

  it('shots without distance and not on green default to approach', () => {
    expect(
      getShotCategory({ lieType: 'fairway', distanceToTarget: undefined }, 4, 2),
    ).toBe('approach')
  })

  it('priority: 30 yd check beats off_tee — driveable par 4 from tee at 30 yd → around_green', () => {
    // Documents the impl's branch ordering: green-check, then 30yd
    // around-green, then off_tee. A tee shot 30 yd from the pin on a
    // par 4 is therefore around_green, not off_tee. Probably not what
    // a player would expect — pinned so a refactor that flips the
    // priority surfaces here.
    expect(
      getShotCategory({ lieType: 'tee', distanceToTarget: 30 }, 4, 1),
    ).toBe('around_green')
  })

  it('priority: green check beats 30 yd — putt from 25 yd → putting', () => {
    // Same priority story for the green check.
    expect(
      getShotCategory({ lieType: 'green', distanceToTarget: 25 }, 4, 3),
    ).toBe('putting')
  })
})

describe('inferShot — userBag-aware club selection', () => {
  it('userBag with typical_distance_yards picks the closest user club', () => {
    const start = offsetLatYards(TEE.lat, 220)
    const end = offsetLatYards(TEE.lat, 370)
    const result = inferShot(
      placedShot({
        shotNumber: 2,
        startLat: start,
        endLat: end,
        totalShotsOnHole: 4,
        userBag: [
          { club_type: '7i', typical_distance_yards: 150 },
          { club_type: '6i', typical_distance_yards: 165 },
          { club_type: '8i', typical_distance_yards: 135 },
          { club_type: 'pw', typical_distance_yards: 105 },
        ],
      }),
    )
    // The bag's 7i at 150 yd matches the 150 yd shot exactly; the
    // table would have suggested 6i. Bag wins when distances exist.
    expect(result.suggestedClub).toBe('7i')
  })

  it('userBag without typical_distance_yards swaps to nearest owned canonical club', () => {
    // Table picks 6i for a 150 yd approach. Bag has no 6i so we should
    // step out — prefer one step longer (5i) over shorter (7i) so the
    // approach doesn't systematically come up short.
    const start = offsetLatYards(TEE.lat, 220)
    const end = offsetLatYards(TEE.lat, 370)
    const result = inferShot(
      placedShot({
        shotNumber: 2,
        startLat: start,
        endLat: end,
        totalShotsOnHole: 4,
        userBag: [
          { club_type: 'driver' },
          { club_type: '5i' },
          { club_type: '7i' },
          { club_type: 'pw' },
          { club_type: 'putter' },
        ],
      }),
    )
    expect(result.suggestedClub).toBe('5i')
  })

  it('empty userBag falls back to the static table', () => {
    const start = offsetLatYards(TEE.lat, 220)
    const end = offsetLatYards(TEE.lat, 370)
    const result = inferShot(
      placedShot({
        shotNumber: 2,
        startLat: start,
        endLat: end,
        totalShotsOnHole: 4,
        userBag: [],
      }),
    )
    expect(result.suggestedClub).toBe('6i')
  })

  it('userBag with custom non-canonical club_type returns the custom string', () => {
    // A 130 yd shot — table picks 7i. Bag has only a custom utility
    // 'chipper' calibrated at 130. clubFromUserDistances should match
    // distance regardless of canonical-ness, returning the custom string.
    const start = offsetLatYards(TEE.lat, 240)
    const end = offsetLatYards(TEE.lat, 370)
    const result = inferShot(
      placedShot({
        shotNumber: 2,
        startLat: start,
        endLat: end,
        totalShotsOnHole: 4,
        userBag: [
          { club_type: 'chipper', typical_distance_yards: 130 },
          { club_type: 'driver', typical_distance_yards: 250 },
        ],
      }),
    )
    expect(result.suggestedClub).toBe('chipper')
  })

  it('a bag where only the driver has a distance does not guess driver for a 150 yd approach', () => {
    // Table says 6i; the bag carries 6i, so the far-off driver distance
    // (100 yd away) must not win.
    const result = inferShot(
      placedShot({
        shotNumber: 2,
        startLat: offsetLatYards(TEE.lat, 220),
        endLat: offsetLatYards(TEE.lat, 370),
        userBag: [
          { club_type: 'driver', typical_distance_yards: 250 },
          { club_type: '6i' },
          { club_type: '7i' },
        ],
      }),
    )
    expect(result.suggestedClub).toBe('6i')
  })

  it('a club within 20 yd of the shot still wins over the table', () => {
    // 150 yd shot, the player's 8i goes 168 — 18 yd off, still the guess.
    const result = inferShot(
      placedShot({
        shotNumber: 2,
        startLat: offsetLatYards(TEE.lat, 220),
        endLat: offsetLatYards(TEE.lat, 370),
        userBag: [{ club_type: '8i', typical_distance_yards: 168 }, { club_type: '6i' }],
      }),
    )
    expect(result.suggestedClub).toBe('8i')
  })

  it('never guesses the putter off the green from its typical distance', () => {
    // A 20 yd pitch from 40 yd out (fringe lie); the putter's 8 yd median
    // is the nearest distance but the table's lw stands.
    const result = inferShot(
      placedShot({
        shotNumber: 3,
        startLat: offsetLatYards(TEE.lat, 340),
        endLat: offsetLatYards(TEE.lat, 360),
        userBag: [
          { club_type: 'putter', typical_distance_yards: 8 },
          { club_type: 'lw' },
        ],
      }),
    )
    expect(result.suggestedClub).toBe('lw')
  })

  it('userBag never overrides putter on the green', () => {
    // Even with a wedge calibrated at near-zero, a putt must still
    // suggest putter — the green-check happens before the bag swap.
    const start = offsetLatYards(TEE.lat, 379)
    const end = offsetLatYards(TEE.lat, 380)
    const result = inferShot(
      placedShot({
        shotNumber: 3,
        startLat: start,
        endLat: end,
        totalShotsOnHole: 3,
        userBag: [
          { club_type: 'lw', typical_distance_yards: 1 },
          { club_type: 'putter', typical_distance_yards: 0 },
        ],
      }),
    )
    expect(result.suggestedClub).toBe('putter')
  })
})

describe('placedStartIsPutt: the ball being placed reads as a putt', () => {
  it('matches the green lie the review gives it: within 15 yd of the pin, never the tee shot', () => {
    // A missed putt's ball, 4 yd from the pin, as shot 4.
    expect(placedStartIsPutt(false, 4)).toBe(true)
    expect(placedStartIsPutt(false, 15)).toBe(true)
    // 16 yd: fringe in the review, so yards and the off-green table.
    expect(placedStartIsPutt(false, 16)).toBe(false)
    // A tee shot is never a putt, however short the hole.
    expect(placedStartIsPutt(true, 4)).toBe(false)
  })
})

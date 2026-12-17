import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  capFirst,
  categoriesFor,
  categoryOf,
  conflictWords,
  countWord,
  distanceText,
  distanceUnitAbbr,
  filtersDoneWords,
  findingLine,
  latestLine,
  latestParts,
  latestWords,
  missRows,
  puttMissHeadline,
  mostlyTeeShots,
  practiceCategory,
  readQuality,
  recordedNote,
  ringSpread,
  shortDate,
  shotParts,
  shotWords,
  tallyWords,
  wholeDistance,
  type ShotExtras,
} from './shot-pattern-words'
import type { PuttMissCounts, PuttMissTally, RecentVsAll } from './shot-patterns'
import { SHOT_SHAPE_LABELS, SHOT_START_LINE_LABELS } from './constants'
import { computeDispersionStats, shapeTally, startLineTally, type DispersionPoint } from './shot-patterns'

// Every expected sentence below is worked by hand from the points: averages,
// population SDs, the 2·SE + 2 yd rule in aimAdvice, and missLean's 70%.

let seq = 0
function pt(lat: number, along: number, over: Partial<DispersionPoint> = {}): DispersionPoint {
  return { id: `p${seq++}`, lateralOffsetYards: lat, distanceOffsetYards: along, ...over }
}
const alternate = (n: number, a: number, b: number) => Array.from({ length: n }, (_, i) => (i % 2 ? b : a))
function pattern(lats: number[], alongs: number[], over: Partial<DispersionPoint> = {}) {
  const points = lats.map((l, i) => pt(l, alongs[i]!, over))
  return { points, stats: computeDispersionStats(points)! }
}
// 7 at 2 short, 3 at 6 long: average 0.4 long (inside the 2 yd floor), and
// 70% short, so missLean says short.
const LEAN_SHORT = [-2, -2, -2, -2, -2, -2, -2, 6, 6, 6]

describe('findingLine', () => {
  it('centred, but most finish short: says so and keeps the aim', () => {
    const { points, stats } = pattern(alternate(10, -3, 3), LEAN_SHORT)
    expect(findingLine(stats, points, '7i', 'yards', false)).toBe(
      'Your 7-iron finishes centred on your aim, though most finish a little short. That’s inside the spread; keep your aim.',
    )
  })

  it('centred on both axes, deeper than wide: misses more by distance', () => {
    // SD 3 across, 4 along: 4 > 1.25 × 3.
    const { points, stats } = pattern(alternate(10, -3, 3), alternate(10, -4, 4))
    expect(findingLine(stats, points, '7i', 'yards', false)).toBe(
      'Your 7-iron finishes centred on your aim, and misses more by distance than by line. That’s inside the spread; keep your aim.',
    )
  })

  it('centred on both axes, as deep as wide: no distance clause', () => {
    const { points, stats } = pattern(alternate(10, -3, 3), alternate(10, 3, -3))
    expect(findingLine(stats, points, '8i', 'yards', false)).toBe(
      'Your 8-iron finishes centred on your aim. That’s inside the spread; keep your aim.',
    )
  })

  it('one axis advised, the other leaning: names both, fixes only the advised one', () => {
    // 9 / 11 right: average 10, SD 1, SE 1/3, so 10 yd right is beyond noise.
    const { points, stats } = pattern(alternate(10, 9, 11), LEAN_SHORT)
    expect(findingLine(stats, points, '7i', 'yards', false)).toBe(
      'Your 7-iron finishes about 10 yd right, though most finish a little short. Aim about 10 yd left.',
    )
  })

  it('both axes advised: aim and club', () => {
    const { points, stats } = pattern(alternate(10, 4, 6), alternate(10, -3, -5))
    expect(findingLine(stats, points, '7i', 'yards', false)).toBe(
      'Your 7-iron finishes about 4 yd short and 5 yd right. Aim about 5 yd left and take a little more club.',
    )
    expect(findingLine(stats, points, '7i', 'meters', false)).toBe(
      'Your 7-iron finishes about 4 m short and 5 m right. Aim about 5 m left and take a little more club.',
    )
  })

  it('a distance miss alone, level across', () => {
    const { points, stats } = pattern(alternate(10, -3, 3), alternate(10, 7, 9))
    expect(findingLine(stats, points, 'pw', 'yards', false)).toBe(
      'Your pitching wedge finishes about 8 yd long. Take a little less club.',
    )
  })

  it('tee club: width only, centred', () => {
    // ±10 across: SD 10, 68% half-width 15.096, so 30 yd side to side.
    const { points, stats } = pattern(alternate(10, -10, 10), alternate(10, -30, 30), { lieType: 'tee' })
    expect(findingLine(stats, points, 'driver', 'yards', true)).toBe(
      'Two in three of your driver shots finish inside 30 yd side to side, centred on your aim. That’s inside the spread; keep your aim.',
    )
  })

  it('tee club: centred but most finish right', () => {
    // 8 at 5 right, 2 at 20 left: average 0, SD 10 (30 yd wide), 80% right.
    const lats = [5, 5, 5, 5, 5, 5, 5, 5, -20, -20]
    const { points, stats } = pattern(lats, alternate(10, -30, 30), { lieType: 'tee' })
    expect(findingLine(stats, points, 'driver', 'yards', true)).toBe(
      'Two in three of your driver shots finish inside 30 yd side to side, centred on your aim, though most finish right. That’s inside the spread; keep your aim.',
    )
  })

  it('tee club: a side miss moves the aim', () => {
    const { points, stats } = pattern(alternate(10, -7, -9), alternate(10, -30, 30), { lieType: 'tee' })
    expect(findingLine(stats, points, '3w', 'yards', true)).toBe(
      'Two in three of your 3-wood shots finish inside 3 yd side to side, centred about 8 yd left of your aim. Aim about 8 yd right.',
    )
  })
})

describe('mostlyTeeShots', () => {
  it('needs more than half from the tee', () => {
    expect(mostlyTeeShots([pt(0, 0, { lieType: 'tee' }), pt(0, 0, { lieType: 'tee' }), pt(0, 0)])).toBe(true)
    expect(mostlyTeeShots([pt(0, 0, { lieType: 'tee' }), pt(0, 0, { lieType: 'fairway' })])).toBe(false)
  })
})

describe('practiceCategory', () => {
  it('off the tee for a wood, or for mostly tee shots; approach otherwise', () => {
    expect(practiceCategory('3w', [pt(0, 0, { lieType: 'fairway' })])).toBe('off_tee')
    expect(practiceCategory('7i', [pt(0, 0, { lieType: 'tee' }), pt(0, 0, { lieType: 'tee' }), pt(0, 0)])).toBe('off_tee')
    expect(practiceCategory('7i', [pt(0, 0, { lieType: 'tee' }), pt(0, 0, { lieType: 'fairway' })])).toBe('approach')
  })
})

describe('readQuality', () => {
  it('early under 10, fair under 30, solid from 30', () => {
    expect([9, 10, 29, 30].map(readQuality)).toEqual(['an early read', 'a fair read', 'a fair read', 'a solid read'])
  })
})

describe('latestLine', () => {
  // Only the two 68% half-widths are read; the line gives full widths (×2).
  const rva = (recent: number, all: number) => ({ recent: { cone68: { lateral: recent } }, all: { cone68: { lateral: all } } }) as unknown as RecentVsAll
  it('narrower than all of them: down from', () => {
    // 2·12 = 24 now, 2·15.5 = 31 over all.
    expect(latestLine(rva(12, 15.5), 20, 98, 'yards')).toBe('Your latest 20: two in three inside 24 yd wide, down from 31 over all 98.')
  })
  it('wider: up from, in metres', () => {
    // 2·15 = 30 yd = 27.4 m → 27; 2·10 = 20 yd = 18.3 m → 18.
    expect(latestLine(rva(15, 10), 20, 24, 'meters')).toBe('Your latest 20: two in three inside 27 m wide, up from 18 over all 24.')
  })
  it('under a yard apart: about the same', () => {
    // 2·12 = 24 vs 2·12.4 = 24.8: 0.8 yd apart.
    expect(latestLine(rva(12, 12.4), 20, 30, 'yards')).toBe('Your latest 20: two in three inside 24 yd wide, about the same as 25 over all 30.')
  })
})

describe('latestParts', () => {
  const rva = (recent: number, all: number) => ({ recent: { cone68: { lateral: recent } }, all: { cone68: { lateral: all } } }) as unknown as RecentVsAll
  it('marks the change word and which way the pattern moved', () => {
    const wider = latestParts(rva(15, 10), 20, 24, 'yards')
    expect(wider).toMatchObject({ change: 'up from', trend: 'wider', now: 30, was: 20 })
    expect(wider.before + wider.change + wider.after).toBe('Your latest 20: two in three inside 30 yd wide, up from 20 over all 24.')
    expect(latestParts(rva(12, 15.5), 20, 98, 'yards')).toMatchObject({ change: 'down from', trend: 'narrower' })
    expect(latestParts(rva(12, 12.4), 20, 30, 'yards')).toMatchObject({ change: 'about the same as', trend: 'same' })
  })
})

describe('latestWords', () => {
  it('words an in-between frame of a count: whole figures, and the change word for those figures', () => {
    // Mid-count from 38 vs 39 (down) to 27 vs 23 (up): 26.6 vs 30.2 still reads down.
    const mid = latestWords(26.6, 30.2, 20, 37.6, 'yards')
    expect(mid.before + mid.change + mid.after).toBe('Your latest 20: two in three inside 27 yd wide, down from 30 over all 38.')
    expect(latestWords(27, 23, 20, 38, 'yards')).toMatchObject({ change: 'up from', trend: 'wider' })
  })
})

describe('missRows', () => {
  const at = (along: number, across: number) => ({ distanceOffsetYards: along, lateralOffsetYards: across }) as DispersionPoint
  it('one row per axis, the bigger side first with the other as its note', () => {
    // 3 short, 1 long, 1 level; 1 left, 3 right, 1 on line.
    const points = [at(-5, 4), at(-3, 2), at(-1, 0), at(4, -2), at(0, 6)]
    expect(missRows(points)).toEqual([
      { label: 'Finishes short', count: 3, note: '1 long' },
      { label: 'Finishes right', count: 3, note: '1 left' },
    ])
  })
  it('long and left when they lead; a tie reads short and right', () => {
    expect(missRows([at(5, -3), at(6, -1), at(-2, 2)])).toEqual([
      { label: 'Finishes long', count: 2, note: '1 short' },
      { label: 'Finishes left', count: 2, note: '1 right' },
    ])
    expect(missRows([at(-1, -1), at(1, 1)])).toEqual([
      { label: 'Finishes short', count: 1, note: '1 long' },
      { label: 'Finishes right', count: 1, note: '1 left' },
    ])
  })
})

describe('filtersDoneWords', () => {
  it('a pattern, or no filter on: show the count', () => {
    expect(filtersDoneWords(5, true, 'from the rough')).toBe('Show 5 shots')
    expect(filtersDoneWords(1, false, '')).toBe('Show 1 shot')
  })
  it('a filter with too few: only n, or none', () => {
    expect(filtersDoneWords(4, true, 'from the rough, uphill')).toBe('Only 4 from the rough, uphill')
    expect(filtersDoneWords(0, true, 'from the rough')).toBe('No shots from the rough')
  })
})

describe('distance words', () => {
  it('whole units, no sign', () => {
    expect(wholeDistance(-4.6, 'yards')).toBe(5)
    expect(distanceText(10, 'meters')).toBe('9 m')
    expect(distanceText(-12.4, 'yards')).toBe('12 yd')
  })
})

describe('ringSpread', () => {
  const d = (sampleSize: number) => ({
    alongMean: 0, perpMean: 0, along68: 19.6, along95: 30, perp68: 38.4, perp95: 60, points: [], sampleSize,
  })
  it('the 68% ring\'s half-width and half-length, whole units', () => {
    expect(ringSpread(d(10), 'yards')).toBe('±38 wide · ±20 long')
    expect(ringSpread(d(12), 'meters')).toBe('±35 wide · ±18 long')
  })
  it('none below the ring\'s ten shots, or with no pattern', () => {
    expect(ringSpread(d(9), 'yards')).toBeNull()
    expect(ringSpread(null, 'yards')).toBeNull()
  })
})

describe('tallyWords', () => {
  const shapes = (...s: (DispersionPoint['shape'])[]) => s.map((shape) => pt(0, 0, { shape }))

  it('nothing recorded', () => {
    const points = shapes(null, null, null, null, null, null, null, null)
    expect(tallyWords(shapeTally(points, false), SHOT_SHAPE_LABELS, 8)).toEqual({ value: '—', note: 'Not recorded on any of these 8 shots yet' })
  })

  it('under five recorded', () => {
    const points = shapes('draw', 'draw', 'fade', null, null, null, null, null)
    expect(tallyWords(shapeTally(points, false), SHOT_SHAPE_LABELS, 8)).toEqual({ value: '—', note: 'Recorded on 3 of 8; five needed' })
  })

  it('mostly one, plural', () => {
    const points = shapes('draw', 'draw', 'draw', 'draw', 'draw', 'fade', 'fade')
    expect(tallyWords(shapeTally(points, false), SHOT_SHAPE_LABELS, 9).value).toBe('Mostly draws')
  })

  it('all one, invariant word', () => {
    const points = shapes('straight', 'straight', 'straight', 'straight', 'straight')
    expect(tallyWords(shapeTally(points, false), SHOT_SHAPE_LABELS, 5)).toEqual({ value: 'Straight', note: 'Recorded on 5 of 5' })
  })

  it('all pushes', () => {
    const points = ['push', 'push', 'push', 'push', 'push'].map((startLine) => pt(0, 0, { startLine: startLine as 'push' }))
    expect(tallyWords(startLineTally(points, false), SHOT_START_LINE_LABELS, 5).value).toBe('Pushes')
  })

  it('left-handed: a fade and a slice curve left', () => {
    // 2 fades, 2 slices, 2 draws: no value holds half, so mixed; for a
    // left-hander fades and slices go left (4) against the draws (2).
    const points = shapes('fade', 'fade', 'slice', 'slice', 'draw', 'draw')
    expect(tallyWords(shapeTally(points, true), SHOT_SHAPE_LABELS, 6).value).toBe('Mixed, leans left')
    expect(tallyWords(shapeTally(points, false), SHOT_SHAPE_LABELS, 6).value).toBe('Mixed, leans right')
  })
})

describe('shot readout', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 9, 20, 12))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const extras: ShotExtras = { contact: 'solid', hole: 7, roundId: 'r1', course: 'Pine Valley' }

  it('everything recorded', () => {
    const p = pt(6.6, -4.4, { shape: 'draw', startLine: 'push', lieType: 'fairway', playedAt: '2025-03-09' })
    expect(shotParts(p, extras, 'yards', 'agree')).toEqual({
      where: '4 yd short, 7 yd right',
      recorded: 'Draw · push · solid · from the fairway',
      flag: null,
      when: 'Hole 7 · Mar 9, 2025 · Pine Valley',
    })
  })

  it('no shape recorded', () => {
    const p = pt(0.4, 0.6, { playedAt: '2026-10-12T00:00:00Z' })
    expect(shotWords(p, undefined, 'yards', 'none')).toEqual([
      'Level with the aim, on line',
      'Nothing recorded',
      'Shape and start line not recorded',
      'Oct 12',
    ])
  })

  it('a conflict is flagged over what is missing', () => {
    const p = pt(-12, 2, { shape: 'fade', startLine: 'pull' })
    expect(shotParts(p, undefined, 'yards', 'conflict').flag).toBe('A fade from a pull can’t finish here: check this shot')
    expect(conflictWords(pt(30, 0, { startLine: 'on_line' }))).toBe('It finished too far off its recorded start line: check this shot')
    expect(conflictWords(pt(30, 0, { shape: 'hook' }))).toBe('It finished too far off its recorded shape: check this shot')
  })

  it('shortDate drops this year and rejects junk', () => {
    expect(shortDate('2026-01-05')).toBe('Jan 5')
    expect(shortDate('2024-12-31T23:00:00-06:00')).toBe('Dec 31, 2024')
    expect(shortDate('soon')).toBeNull()
  })
})

describe('shot groups', () => {
  it('screen order, mirrored for a left-hander', () => {
    expect(categoriesFor('shape', false).map((c) => c.key)).toEqual(['hook', 'draw', 'straight', 'fade', 'slice'])
    expect(categoriesFor('shape', true).map((c) => c.key)).toEqual(['slice', 'fade', 'straight', 'draw', 'hook'])
    expect(categoriesFor('start', true).map((c) => c.label)).toEqual(['Push', 'On line', 'Pull'])
    expect(categoriesFor('contact', true).map((c) => c.key)).toEqual(['solid', 'fat', 'thin', 'topped', 'shank'])
    expect(categoriesFor('none', false)).toEqual([])
  })

  it('categoryOf reads the axis, contact from the extras', () => {
    const p = pt(0, 0, { shape: 'fade' })
    expect(categoryOf(p, undefined, 'shape')).toBe('fade')
    expect(categoryOf(p, undefined, 'start')).toBe('none')
    expect(categoryOf(p, { contact: 'thin', hole: null, roundId: null, course: null }, 'contact')).toBe('thin')
  })

  it('countWord plurals', () => {
    expect([countWord('draw', 'Draw', 3), countWord('push', 'Push', 2), countWord('straight', 'Straight', 2), countWord('fade', 'Fade', 1)]).toEqual([
      '3 draws',
      '2 pushes',
      '2 straight',
      '1 fade',
    ])
  })

  it('recordedNote counts what is recorded, or says how to record it', () => {
    const points = [pt(0, 0, { startLine: 'pull' }), pt(0, 0, { startLine: 'push' }), pt(0, 0)]
    expect(recordedNote('start', points, {}, '7-iron')).toEqual({ recorded: 2, note: 'Start line recorded on 2 of 3.' })
    expect(recordedNote('shape', points, {}, '7-iron')).toEqual({
      recorded: 0,
      note: 'No 7-iron shot here has its shape recorded yet. Set it in a shot’s result after the hole.',
    })
  })
})

describe('capFirst / distanceUnitAbbr', () => {
  it('capitalises only the first letter and leaves an empty string alone', () => {
    expect(capFirst('mostly draws')).toBe('Mostly draws')
    expect(capFirst('')).toBe('')
  })
  it('names the unit the player reads distances in', () => {
    expect(distanceUnitAbbr('yards')).toBe('yd')
    expect(distanceUnitAbbr('meters')).toBe('m')
  })
})

describe('puttMissHeadline', () => {
  const counts = (short: number, long: number, left: number, right: number, sl = 0, sr = 0, ll = 0, lr = 0): PuttMissCounts => ({
    misses: Math.max(short + long, left + right),
    short,
    long,
    left,
    right,
    corners: { shortLeft: sl, shortRight: sr, longLeft: ll, longRight: lr },
    onLine: { short: 0, long: 0 },
  })
  // The #747 mock: 40 misses, 24 short, 16 long, 13 left, 21 right; corners 8/13/5/8.
  const mock: PuttMissTally = {
    ...counts(24, 16, 13, 21, 8, 13, 5, 8),
    bands: { inside6: counts(5, 7, 3, 7), mid: counts(10, 6, 5, 9), outside15: counts(9, 3, 5, 5) },
  }

  it('says the commonest corner (A)', () => {
    expect(puttMissHeadline(mock, 'corners')).toBe('Your missed putts finish short and right most often: 13 of 40.')
  })

  it('says both axes (B)', () => {
    expect(puttMissHeadline(mock, 'bars')).toBe('Your missed putts finish short: 24 of 40. Sideways, they go right more than left.')
  })

  it('leads with the most lopsided band and names one leaning the other way (C)', () => {
    // 15 and out: 9 of 12 short (75%) beats 6–15 (10 of 16, 62.5%); inside 6 leans long (7 of 12).
    expect(puttMissHeadline(mock, 'length')).toBe('From 15 ft and out, your misses finish short: 9 of 12. Inside 6 ft they go long.')
  })

  it('skips bands under 8 misses and falls back to the All sentence', () => {
    const thin: PuttMissTally = {
      ...counts(7, 3, 2, 2),
      bands: { inside6: counts(0, 3, 0, 0), mid: counts(0, 0, 0, 0), outside15: counts(7, 0, 2, 2) },
    }
    expect(puttMissHeadline(thin, 'length')).toBe('Your missed putts finish short: 7 of 10. Sideways, they split evenly.')
  })

  it('handles ties and no misses', () => {
    const even: PuttMissTally = { ...counts(4, 4, 0, 0, 0, 0, 0, 0), bands: mock.bands }
    expect(puttMissHeadline(even, 'bars')).toBe('Your missed putts finish short as often as long.')
    const twoCorners: PuttMissTally = { ...counts(4, 4, 4, 4, 2, 2, 2, 2), bands: mock.bands }
    expect(puttMissHeadline(twoCorners, 'corners')).toBe('Your missed putts spread across the corners.')
    const none: PuttMissTally = { ...counts(0, 0, 0, 0), bands: { inside6: counts(0, 0, 0, 0), mid: counts(0, 0, 0, 0), outside15: counts(0, 0, 0, 0) } }
    expect(puttMissHeadline(none, 'length')).toBeNull()
  })
})

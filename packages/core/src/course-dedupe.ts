// Duplicate courses: find the rows that are one course stored more than once,
// pick the row to keep, and plan the by-number fold of the others into it.
// scripts/dedupe-courses.ts reads the rows and applies the plan
// (merge_duplicate_courses, 0078); the crawler uses unclaimedHoles so the next
// crawl doesn't hand the same holes to a second row again.
// Rules and thresholds: docs/internal/dedupe-2026-12-18/plan.md (analysis/*.py).

export interface DedupeCourseRow {
  id: string
  name: string
  externalId: string | null
  state: string | null
  /** Centroid; null when the row has none (then its holes stand in for it). */
  lat: number | null
  lng: number | null
}

/** A hole row (not a loop_of repeat) as the duplicate search reads it. */
export interface DedupeHoleRow {
  courseId: string
  number: number
  pinLat: number | null
  pinLng: number | null
  teeLat: number | null
  teeLng: number | null
}

export type DedupeSignal = 'pin' | 'name'

export interface DuplicateGroup {
  members: string[]
  signals: DedupeSignal[]
  /**
   * Member pairs that are different courses: their shared holes say so (bleed,
   * theft, junk, facility siblings) or their names do (North / South). The
   * union reached them through a third row; such a group is not merged.
   */
  differentPairs: number
}

const MATCH_M = 5
const NAME_KM = 2

function metres(aLat: number, aLng: number, bLat: number, bLng: number): number {
  return 111320 * Math.hypot(aLat - bLat, (aLng - bLng) * Math.cos((aLat * Math.PI) / 180))
}

// Words of a name for the "same course?" similarity (analysis/cls.py).
const STOP = new Set(
  'golf course club country cc gc the at and of links resort & course- - par 3 executive municipal muni g c lake'.split(' '),
)
const SIDES = new Set('north south east west old new red white blue gold green black'.split(' '))
const JUNK = /^(#\s*\d|green\b|tee\b|tee box|clubhouse|club house|driving range|practice|putting|hole\s*\d)/i
const GENERIC =
  /^(golf course|golf club|golfplatz|golf|championship course|executive course|par 3( course)?|(north|south|east|west) course)\b\s*(\(.*\))?$/i
const FEATURE =
  /^\s*(\d+(st|nd|rd|th)?\s*(green|tee|hole|fairway)|(green|tee|hole)\s*#?\s*\d+|#\s*\d+)|\b(tee box|driving range|putting green|practice green|clubhouse|club house)\b/i

function nameTokens(name: string): Set<string> {
  return new Set(
    name
      .toLowerCase()
      .replace(/'/g, '')
      .replace(/[^a-z0-9 ]/g, ' ')
      .split(' ')
      .filter((t) => t && !STOP.has(t)),
  )
}

function similarity(a: string, b: string): number | null {
  const A = nameTokens(a)
  const B = nameTokens(b)
  if (!A.size || !B.size) return null
  let both = 0
  for (const t of A) if (B.has(t)) both++
  return both / Math.min(A.size, B.size)
}

function sideConflict(a: string, b: string): boolean {
  const A = [...nameTokens(a)].filter((t) => SIDES.has(t))
  const B = [...nameTokens(b)].filter((t) => SIDES.has(t))
  return A.length > 0 && B.length > 0 && A.sort().join() !== B.sort().join()
}

export const isGenericCourseName = (name: string) => GENERIC.test(name)

// The name key two rows must share for a name match (plan §1, "Same normalised name").
const NAME_STOP = new Set('the golf course club country cc gc and at of links resort'.split(' '))
export function dedupeNameKey(name: string): string {
  return name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t && !NAME_STOP.has(t))
    .join(' ')
}

interface PairCount {
  pins: number
  tees: number
}

// Hole pairs within 5 m on two different courses, per course pair (plan §1 SQL).
function holeMatches(holes: DedupeHoleRow[], pick: (h: DedupeHoleRow) => [number, number] | null) {
  const cell = (v: number) => Math.floor(v * 5000)
  const grid = new Map<string, { h: DedupeHoleRow; lat: number; lng: number }[]>()
  for (const h of holes) {
    const p = pick(h)
    if (!p) continue
    const k = `${cell(p[0])},${cell(p[1])}`
    const arr = grid.get(k) ?? []
    arr.push({ h, lat: p[0], lng: p[1] })
    grid.set(k, arr)
  }
  const out = new Map<string, number>()
  for (const arr of grid.values()) {
    for (const a of arr) {
      const bx = cell(a.lat)
      const by = cell(a.lng)
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          for (const b of grid.get(`${bx + dx},${by + dy}`) ?? []) {
            if (!(a.h.courseId < b.h.courseId)) continue
            if (metres(a.lat, a.lng, b.lat, b.lng) > MATCH_M) continue
            const key = `${a.h.courseId}|${b.h.courseId}`
            out.set(key, (out.get(key) ?? 0) + 1)
          }
        }
    }
  }
  return out
}

type PinKind = 'junk' | 'bleed' | 'dup' | 'dup-partial' | 'theft-full' | 'review-facility'

// analysis/cls.py + groups.py: what two rows that share holes are.
function pinPairKind(a: DedupeCourseRow, b: DedupeCourseRow, holesA: number, holesB: number, c: PairCount): PinKind {
  const m = Math.max(c.pins, c.tees)
  const ovBig = m / (Math.max(holesA, holesB) || 1)
  const sim = similarity(a.name, b.name)
  if ((JUNK.test(a.name) && holesA <= m) || (JUNK.test(b.name) && holesB <= m)) return 'junk'
  if (sideConflict(a.name, b.name)) return 'bleed'
  const similar = (sim ?? 0) >= 0.5 || GENERIC.test(a.name) || GENERIC.test(b.name) || sim === null
  if (similar && ovBig >= 0.5) return 'dup'
  if (similar) return sim !== null && !(sim === 1 && ovBig >= 0.25) ? 'review-facility' : 'dup-partial'
  if (ovBig >= 0.75) return 'theft-full'
  return 'bleed'
}

function centroids(courses: DedupeCourseRow[], holes: DedupeHoleRow[]) {
  const sums = new Map<string, [number, number, number]>()
  for (const h of holes) {
    for (const [la, lo] of [
      [h.pinLat, h.pinLng],
      [h.teeLat, h.teeLng],
    ]) {
      if (la == null || lo == null) continue
      const s = sums.get(h.courseId) ?? [0, 0, 0]
      sums.set(h.courseId, [s[0] + la, s[1] + lo, s[2] + 1])
    }
  }
  const out = new Map<string, { lat: number; lng: number }>()
  for (const c of courses) {
    if (c.lat != null && c.lng != null) out.set(c.id, { lat: c.lat, lng: c.lng })
    else {
      const s = sums.get(c.id)
      if (s) out.set(c.id, { lat: s[0] / s[2], lng: s[1] / s[2] })
    }
  }
  return out
}

/**
 * The same-course groups among `courses` (rows already merged left out by the
 * caller). Two rows join when they share holes (pin or tee within 5 m) and the
 * names say same course, or when their name keys are equal and their centroids
 * are within 2 km, unless their shared holes say different courses (bleed,
 * theft, junk, facility siblings: never merged here).
 */
export function findDuplicateGroups(courses: DedupeCourseRow[], holes: DedupeHoleRow[]): DuplicateGroup[] {
  const byId = new Map(courses.map((c) => [c.id, c]))
  const known = holes.filter((h) => byId.has(h.courseId))
  const holeCount = new Map<string, number>()
  for (const h of known) holeCount.set(h.courseId, (holeCount.get(h.courseId) ?? 0) + 1)
  const pins = holeMatches(known, (h) => (h.pinLat != null && h.pinLng != null ? [h.pinLat, h.pinLng] : null))
  const tees = holeMatches(known, (h) => (h.teeLat != null && h.teeLng != null ? [h.teeLat, h.teeLng] : null))

  const edges: [string, string, DedupeSignal][] = []
  const pinKinds = new Map<string, PinKind>()
  for (const key of new Set([...pins.keys(), ...tees.keys()])) {
    const [ia, ib] = key.split('|') as [string, string]
    const kind = pinPairKind(byId.get(ia)!, byId.get(ib)!, holeCount.get(ia) ?? 0, holeCount.get(ib) ?? 0, {
      pins: pins.get(key) ?? 0,
      tees: tees.get(key) ?? 0,
    })
    pinKinds.set(key, kind)
    if (kind === 'dup' || kind === 'dup-partial') edges.push([ia, ib, 'pin'])
  }

  const at = centroids(courses, known)
  const byKey = new Map<string, DedupeCourseRow[]>()
  for (const c of courses) {
    const k = dedupeNameKey(c.name)
    if (!k || !at.has(c.id)) continue
    byKey.set(k, [...(byKey.get(k) ?? []), c])
  }
  for (const rows of byKey.values()) {
    for (let i = 0; i < rows.length; i++)
      for (let j = i + 1; j < rows.length; j++) {
        const [a, b] = rows[i]!.id < rows[j]!.id ? [rows[i]!, rows[j]!] : [rows[j]!, rows[i]!]
        if (FEATURE.test(a.name) || FEATURE.test(b.name)) continue
        const pa = at.get(a.id)!
        const pb = at.get(b.id)!
        if (metres(pa.lat, pa.lng, pb.lat, pb.lng) >= NAME_KM * 1000) continue
        const pk = pinKinds.get(`${a.id}|${b.id}`)
        if (pk && pk !== 'dup' && pk !== 'dup-partial') continue
        edges.push([a.id, b.id, 'name'])
      }
  }

  const parent = new Map<string, string>()
  const find = (x: string): string => {
    if (!parent.has(x)) parent.set(x, x)
    let r = x
    while (parent.get(r) !== r) r = parent.get(r)!
    parent.set(x, r)
    return r
  }
  for (const [a, b] of edges) parent.set(find(a), find(b))
  const groups = new Map<string, { members: Set<string>; signals: Set<DedupeSignal> }>()
  for (const [a, b, s] of edges) {
    const g = groups.get(find(a)) ?? { members: new Set(), signals: new Set() }
    g.members.add(a).add(b)
    g.signals.add(s)
    groups.set(find(a), g)
  }
  return [...groups.values()].map((g) => {
    const members = [...g.members].sort()
    let differentPairs = 0
    for (let i = 0; i < members.length; i++)
      for (let j = i + 1; j < members.length; j++) {
        const [a, b] = [members[i]!, members[j]!]
        const pk = pinKinds.get(`${a}|${b}`)
        if ((pk && pk !== 'dup' && pk !== 'dup-partial') || sideConflict(byId.get(a)!.name, byId.get(b)!.name))
          differentPairs++
      }
    return { members, signals: [...g.signals].sort(), differentPairs }
  })
}

export interface DedupeCourseStats extends DedupeCourseRow {
  createdAt: string
  facilityId: string | null
  holes: number
  rounds: number
  holeScores: number
  /** course_tees a player made (created_by set). */
  userTees: number
  playerOutlines: number
  /** green_maps rows with a height grid. */
  grids: number
}

const isOsm = (c: DedupeCourseRow) => (c.externalId ?? '').startsWith('osm_')

/**
 * Best keeper first (plan §1 "Keeper rule"): the copy with player rounds, then
 * player tees or outlines, then the most height grids, then the most holes,
 * then an OSM row, then a non-generic name. Ties: the older row, then id.
 */
export function rankForKeeper<C extends DedupeCourseStats>(members: C[]): C[] {
  const score = (c: C) => [
    c.rounds > 0 ? 1 : 0,
    c.userTees > 0 || c.playerOutlines > 0 ? 1 : 0,
    c.grids,
    c.holes,
    isOsm(c) ? 1 : 0,
    isGenericCourseName(c.name) ? 0 : 1,
    c.name.length < 60 ? 1 : 0,
  ]
  return [...members].sort((a, b) => {
    const sa = score(a)
    const sb = score(b)
    for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) return sb[i]! - sa[i]!
    return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  })
}

export type DedupeKind = 'same-holes' | 'split-holes' | 'stub+holed' | 'empty-stubs'

export function dedupeGroupKind(members: { holes: number }[], signals: DedupeSignal[]): DedupeKind {
  const holed = members.filter((c) => c.holes > 0).length
  if (holed === 0) return 'empty-stubs'
  if (signals.includes('pin')) return 'same-holes'
  return holed > 1 ? 'split-holes' : 'stub+holed'
}

// Australian region labels: states long and short, and the crawl's AU-* tiles.
const AU_REGIONS = new Set(
  [
    'nsw', 'new south wales', 'vic', 'victoria', 'qld', 'queensland', 'sa', 'south australia',
    'wa', 'western australia', 'tas', 'tasmania', 'nt', 'northern territory', 'act',
    'australian capital territory',
  ],
)

/**
 * Whether the members' state labels allow a merge: one label, or labels that
 * differ only as Australian spellings (VIC / Victoria, or an AU-* crawl tile
 * beside a state). Anything else is a cross-state group, refused.
 */
export function sameRegion(states: (string | null)[]): boolean {
  const labels = new Set(
    states
      .map((s) => (s ?? '').trim().toLowerCase())
      .filter(Boolean),
  )
  if (labels.size <= 1) return true
  return [...labels].every((s) => AU_REGIONS.has(s) || s.startsWith('au-'))
}

export interface MergeHole {
  id: string
  courseId: string
  number: number
  loopOf: string | null
  /** hole_scores on this hole. */
  scores: number
  hasGreenMap: boolean
  pinLat: number | null
  pinLng: number | null
}

export interface MergeTee {
  id: string
  courseId: string
  color: string
  isPrimary: boolean
}

export interface MergeConflict {
  holeId: string
  number: number
  /** far: the two holes' pins are over 50 m apart; loop: the keeper's hole is a loop_of repeat. */
  reason: 'far' | 'loop'
  metres: number | null
  scores: number
}

export interface MergePlan {
  keeper: string
  losers: string[]
  /** Loser holes whose number the keeper lacks: they move to the keeper as they are. */
  moveHoles: string[]
  /** Loser holes whose number the keeper has: their scores etc. go to `to`, then they go. */
  remapHoles: { from: string; to: string; number: number; greenMap: boolean }[]
  moveTees: { id: string; clearPrimary: boolean }[]
  remapTees: { from: string; to: string }[]
  conflicts: MergeConflict[]
}

const FAR_M = 50

/**
 * Fold `losers` (best first) into `keeper` by hole number. A loser hole whose
 * number is free moves; one whose number is taken hands its scores to the hole
 * with that number (and its green map, when that hole has none and the greens
 * are the same, pins within 50 m). Tees match on colour. The first loser to
 * bring a number or colour wins it.
 */
export function planCourseMerge(args: {
  keeper: string
  losers: string[]
  holes: MergeHole[]
  tees: MergeTee[]
}): MergePlan {
  const { keeper, losers } = args
  const plan: MergePlan = { keeper, losers, moveHoles: [], remapHoles: [], moveTees: [], remapTees: [], conflicts: [] }
  const byNumber = new Map<number, MergeHole>()
  for (const h of args.holes) if (h.courseId === keeper) byNumber.set(h.number, { ...h })
  for (const loser of losers) {
    const own = args.holes.filter((h) => h.courseId === loser).sort((a, b) => a.number - b.number)
    for (const h of own) {
      const target = byNumber.get(h.number)
      if (!target) {
        plan.moveHoles.push(h.id)
        byNumber.set(h.number, { ...h })
        continue
      }
      const apart =
        h.pinLat != null && h.pinLng != null && target.pinLat != null && target.pinLng != null
          ? metres(h.pinLat, h.pinLng, target.pinLat, target.pinLng)
          : null
      const far = apart != null && apart > FAR_M
      if (far || (target.loopOf && !h.loopOf)) {
        plan.conflicts.push({
          holeId: h.id,
          number: h.number,
          reason: far ? 'far' : 'loop',
          metres: apart == null ? null : Math.round(apart),
          scores: h.scores,
        })
      }
      const greenMap = h.hasGreenMap && !target.hasGreenMap && !far
      if (greenMap) target.hasGreenMap = true
      plan.remapHoles.push({ from: h.id, to: target.id, number: h.number, greenMap })
    }
  }
  const byColor = new Map<string, string>()
  let primaryTaken = false
  for (const t of args.tees)
    if (t.courseId === keeper) {
      byColor.set(t.color, t.id)
      primaryTaken ||= t.isPrimary
    }
  for (const loser of losers) {
    for (const t of args.tees.filter((x) => x.courseId === loser)) {
      const to = byColor.get(t.color)
      if (to) {
        plan.remapTees.push({ from: t.id, to })
        continue
      }
      plan.moveTees.push({ id: t.id, clearPrimary: t.isPrimary && primaryTaken })
      primaryTaken ||= t.isPrimary
      byColor.set(t.color, t.id)
    }
  }
  return plan
}

/** A pin's identity for the crawler's "already on another course" check: about a metre. */
export function pinClaimKey(lat: number, lng: number): string {
  return `${lat.toFixed(5)},${lng.toFixed(5)}`
}

/**
 * The holes `courseId` may take: those whose pin isn't already on another
 * course's hole (`claims`: pinClaimKey -> course id). Holes without a pin pass.
 */
export function unclaimedHoles<H extends { pinLat?: number | null; pinLng?: number | null }>(
  holes: H[],
  courseId: string,
  claims: ReadonlyMap<string, string>,
): H[] {
  return holes.filter((h) => {
    if (h.pinLat == null || h.pinLng == null) return true
    const owner = claims.get(pinClaimKey(h.pinLat, h.pinLng))
    return owner === undefined || owner === courseId
  })
}

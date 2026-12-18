import type { PuttDirectionResult, PuttDistanceResult } from './types.ts'

// Stand-in handicap when a profile hasn't filled one in yet. Picked as
// the rough median of US recreational golfers (USGA mid-handicap)
// so SG baselines and bracket lookups don't degenerate to scratch
// or 30+ for a brand-new user. NEVER store this — only use as a
// transient calc input.
export const DEFAULT_HANDICAP = 15

// Distance-to-target threshold splitting "approach" from "around green"
// for SG categorisation, lie inference, and stats bucketing. Keep the
// three uses (sg-calculator, stats, shotInference) on the same number
// so a shot can't be SG-classified one way and stats-bucketed another.
export const NEAR_GREEN_YARDS = 30

export const CLUBS = [
  'driver',
  '3w',
  '5w',
  '7w',
  '3h',
  '4h',
  '5h',
  '2i',
  '3i',
  '4i',
  '5i',
  '6i',
  '7i',
  '8i',
  '9i',
  'pw',
  'gw',
  'sw',
  'lw',
  'putter',
] as const

// Functional categories used by the bag-setup picklist UI. The free-text
// `name` field captures sub-type (mini driver, chipper, attack wedge, etc).
export const CLUB_CATEGORIES = [
  'driver',
  'wood',
  'hybrid',
  'iron',
  'wedge',
  'utility',
  'putter',
] as const

export type ClubCategory = (typeof CLUB_CATEGORIES)[number]

export const CLUB_CATEGORY_LABELS: Record<ClubCategory, string> = {
  driver: 'Driver',
  wood: 'Wood',
  hybrid: 'Hybrid',
  iron: 'Iron',
  wedge: 'Wedge',
  utility: 'Utility',
  putter: 'Putter',
}

// Map a canonical club_type to its category for the picklist UI. Anything
// not matched here falls back to 'utility' — the catch-all for chippers,
// truly custom one-offs, etc.
export function clubCategoryFor(clubType: string): ClubCategory {
  if (clubType === 'driver') return 'driver'
  if (clubType === 'putter') return 'putter'
  if (clubType === 'mini_driver' || /^\d{1,2}w$/.test(clubType)) return 'wood'
  if (/^\d{1,2}h$/.test(clubType)) return 'hybrid'
  if (/^\d{1,2}i$/.test(clubType)) return 'iron'
  if (
    clubType === 'pw' ||
    clubType === 'gw' ||
    clubType === 'sw' ||
    clubType === 'lw' ||
    clubType === 'aw' ||
    clubType === 'cw' ||
    // Legacy: pre-rename rows from the dev-test phase of issue #164.
    // Kept so any user_clubs row written before the rename still maps
    // to the wedge category. New rows use 'cw'.
    clubType === 'custom_wedge'
  )
    return 'wedge'
  return 'utility'
}

const SHOT_PICKER_GROUP: Record<ClubCategory, string> = {
  driver: 'Woods',
  wood: 'Woods',
  hybrid: 'Woods',
  iron: 'Irons',
  wedge: 'Wedges',
  putter: 'Wedges',
  utility: 'Other',
}

// Shot-editor club picker rows (#611 §19.9): Woods (driver, woods, hybrids) ·
// Irons · Wedges (and putter) · Other (a club_type clubCategoryFor doesn't
// know). Bag order is kept within a group. A group never stands as one lonely
// club: it folds into the next group (or the previous, when it's last).
export function shotPickerClubGroups<T extends { value: string }>(
  clubs: readonly T[],
): { label: string; opts: T[] }[] {
  const groups = ['Woods', 'Irons', 'Wedges', 'Other']
    .map((label) => ({
      label,
      opts: clubs.filter((c) => SHOT_PICKER_GROUP[clubCategoryFor(c.value)] === label),
    }))
    .filter((g) => g.opts.length > 0)
  for (let i = 0; i < groups.length && groups.length > 1; i++) {
    const g = groups[i]!
    if (g.opts.length !== 1) continue
    const into = groups[i + 1] ?? groups[i - 1]!
    into.opts = i + 1 < groups.length ? [...g.opts, ...into.opts] : [...into.opts, ...g.opts]
    groups.splice(i, 1)
    i--
  }
  return groups
}

// A wide rocker's rows, balanced and never one segment left over: at most
// five per row, ceil(n / rows) each.
export function splitBalancedRows<T>(items: readonly T[]): T[][] {
  if (items.length <= 5) return [[...items]]
  const rows = Math.ceil(items.length / 5)
  const per = Math.ceil(items.length / rows)
  const out: T[][] = []
  for (let i = 0; i < items.length; i += per) out.push(items.slice(i, i + per))
  return out
}

// Canonical picklist options per category, surfaced by the bag UIs on
// web and mobile. Lives here (not in app code) so both apps stay in
// lockstep — adding a club_type to the picklist is a one-file edit.
//
// Wedges are name-based (pw → lw covers ~90% of players) plus a `cw`
// slot for grinds outside the standard set. The user captures the
// loft via the bag editor's loft field; the shot picker reads loft
// via formatClubLabel below so a cw chip reads "58°" rather than the
// raw "cw" string.
export const CANONICAL_CLUBS_BY_CATEGORY: Record<ClubCategory, readonly string[]> = {
  driver: ['driver'],
  wood: ['mini_driver', '2w', '3w', '4w', '5w', '7w', '9w', '11w', '13w'],
  hybrid: ['2h', '3h', '4h', '5h', '6h', '7h'],
  iron: ['1i', '2i', '3i', '4i', '5i', '6i', '7i', '8i', '9i'],
  wedge: ['pw', 'gw', 'aw', 'sw', 'lw', 'cw'],
  putter: ['putter'],
  utility: [],
}

// Picker label for a bag entry. Plain club_type for everything except
// the custom-wedge slot (`cw`, or legacy `custom_wedge`), where the
// loft (e.g. "58°") is the meaningful label. Falls back to the club's
// free-text name, then a literal "wedge" when no loft is set.
//
// Underscores in the club_type are rendered as spaces so multi-word
// types (mini_driver, etc.) read cleanly under the bag UI's uppercase
// kicker style — "MINI DRIVER" instead of "MINI_DRIVER".
//
// `opts.hasDuplicateType` lets callers disambiguate two clubs of the
// same `club_type` in the bag (issue #151) — when set and the club has
// a loft, the loft is appended in parens: "lw (58°)" vs "lw (60°)".
// `cw` / `custom_wedge` already render as "58°" so they ignore the flag.
export function formatClubLabel(
  c: {
    club_type: string
    name?: string | null
    loft?: number | null
  },
  opts: { hasDuplicateType?: boolean } = {},
): string {
  if (c.club_type === 'cw' || c.club_type === 'custom_wedge') {
    if (c.loft != null && Number.isFinite(c.loft)) return `${c.loft}°`
    const trimmed = c.name?.trim()
    if (trimmed) return trimmed
    return 'wedge'
  }
  const base = c.club_type.replace(/_/g, ' ')
  if (
    opts.hasDuplicateType &&
    c.loft != null &&
    Number.isFinite(c.loft)
  ) {
    return `${base} (${c.loft}°)`
  }
  return base
}

// The gap chart's row label where a full name won't fit (both apps' phone
// widths), and the past-round map's shot tags: "Dr", "3w", "7i", "PW"; a
// custom wedge reads as its loft.
export function shortClubLabel(c: { club_type: string; loft?: number | null }): string {
  if (c.club_type === 'driver') return 'Dr'
  if (c.club_type === 'mini_driver') return 'Mini'
  if (c.club_type === 'putter') return 'Putter'
  if (c.club_type === 'cw' || c.club_type === 'custom_wedge') {
    return c.loft != null && Number.isFinite(c.loft) ? `${c.loft}°` : 'CW'
  }
  // "7i", not "7I" (reads as 71): the number's letter stays small.
  if (/^\d/.test(c.club_type)) return c.club_type
  return c.club_type.toUpperCase()
}

// A formatClubLabel label on a Sentence-case chip: a word gets its capital
// ("Driver", "Mini driver"), a wedge code reads as one ("PW", "LW (58°)"),
// a numbered club or a loft stays as it is ("5i", "58°").
export function clubChipLabel(label: string): string {
  if (/^[pgaslc]w(?![a-z])/.test(label)) return label.slice(0, 2).toUpperCase() + label.slice(2)
  return label.charAt(0).toUpperCase() + label.slice(1)
}

const WEDGE_NOUNS: Record<string, string> = {
  pw: 'pitching wedge',
  gw: 'gap wedge',
  aw: 'approach wedge',
  sw: 'sand wedge',
  lw: 'lob wedge',
}

// A club as said aloud, for sentences: '7i' → '7-iron', 'sw' → 'sand
// wedge'. Unknown types fall back to the spaced club_type.
export function clubNoun(clubType: string): string {
  const m = /^(\d{1,2})([wih])$/.exec(clubType)
  if (m) return `${m[1]}-${{ w: 'wood', i: 'iron', h: 'hybrid' }[m[2] as 'w' | 'i' | 'h']}`
  return WEDGE_NOUNS[clubType] ?? clubType.replace(/_/g, ' ')
}

// Default 14-club starting bag seeded for new users when their bag is
// empty. 14 is the legal max under USGA rules; we drop the 4-hybrid
// (most amateurs carry either the 5w or the 4h, not both — keeping
// the 5w covers more bag profiles). Players can swap in /settings/bag.
export interface DefaultBagEntry {
  club_type: string
  name: string
  sort_order: number
}

export const DEFAULT_BAG: readonly DefaultBagEntry[] = [
  { club_type: 'driver', name: 'Driver', sort_order: 0 },
  { club_type: '3w', name: '3 Wood', sort_order: 1 },
  { club_type: '5w', name: '5 Wood', sort_order: 2 },
  { club_type: '5h', name: '5 Hybrid', sort_order: 3 },
  { club_type: '5i', name: '5 Iron', sort_order: 4 },
  { club_type: '6i', name: '6 Iron', sort_order: 5 },
  { club_type: '7i', name: '7 Iron', sort_order: 6 },
  { club_type: '8i', name: '8 Iron', sort_order: 7 },
  { club_type: '9i', name: '9 Iron', sort_order: 8 },
  { club_type: 'pw', name: 'Pitching Wedge', sort_order: 9 },
  { club_type: 'gw', name: 'Gap Wedge', sort_order: 10 },
  { club_type: 'sw', name: 'Sand Wedge', sort_order: 11 },
  { club_type: 'lw', name: 'Lob Wedge', sort_order: 12 },
  { club_type: 'putter', name: 'Putter', sort_order: 13 },
] as const

export const LIE_TYPES = [
  'tee',
  'fairway',
  'rough',
  'sand',
  'fringe',
  'recovery',
  'green',
] as const

/** @deprecated retained for migration reads; new code uses
 *  LIE_SLOPES_FORWARD + LIE_SLOPES_SIDE so a lie can have both at once. */
export const LIE_SLOPES = [
  'level',
  'uphill',
  'downhill',
  'ball_above',
  'ball_below',
] as const

export const LIE_SLOPES_FORWARD = ['uphill', 'level', 'downhill'] as const

export const LIE_SLOPES_SIDE = ['ball_above', 'ball_below'] as const

export const SHOT_RESULTS = [
  'solid',
  'push_right',
  'pull_left',
  'fat',
  'thin',
  'shank',
  'topped',
  'penalty',
  'ob',
] as const

// The shot result as three independent, optional axes (#951, migration
// 0057). Left → right is the picker's order. Draw / fade are intended
// shapes, not misses. SHOT_RESULTS above stays as the legacy single value,
// written through legacyShotResult (types.ts).
export const SHOT_CONTACTS = ['solid', 'fat', 'thin', 'topped', 'shank'] as const
export const SHOT_SHAPES = ['hook', 'draw', 'straight', 'fade', 'slice'] as const
export const SHOT_START_LINES = ['pull', 'on_line', 'push'] as const

export const SKILL_LEVELS = ['beginner', 'casual', 'developing', 'competitive', 'professional'] as const

export const GOALS = ['break_100', 'break_90', 'break_80', 'break_70s', 'scratch'] as const

export const FACILITIES = ['range', 'short_game', 'putting', 'sim'] as const

export const SHOT_CATEGORIES = ['off_tee', 'approach', 'around_green', 'putting'] as const

// Live-round capture mode (#791 step 3). 'track_patterns' prompts for an
// explicit aim per shot (dispersion data); 'just_track' records ball
// locations only — score + GPS distances, no aim. Column: rounds.capture_mode.
export const CAPTURE_MODES = ['just_track', 'track_patterns'] as const

// ---------------------------------------------------------------------------
// Display label maps. Stored values stay snake_case + lowercase so the DB
// constraints don't break; render code looks the labels up here so the UI
// reads naturally and falls back to the raw value when something
// unexpected lands in the column.
// ---------------------------------------------------------------------------

export type Club = (typeof CLUBS)[number]
export type LieType = (typeof LIE_TYPES)[number]
/** @deprecated kept for legacy reads; new code uses LieSlopeForward + LieSlopeSide. */
export type LieSlope = (typeof LIE_SLOPES)[number]
export type LieSlopeForward = (typeof LIE_SLOPES_FORWARD)[number]
export type LieSlopeSide = (typeof LIE_SLOPES_SIDE)[number]
export type ShotResult = (typeof SHOT_RESULTS)[number]
export type ShotContact = (typeof SHOT_CONTACTS)[number]
export type ShotShape = (typeof SHOT_SHAPES)[number]
export type ShotStartLine = (typeof SHOT_START_LINES)[number]
export type SkillLevel = (typeof SKILL_LEVELS)[number]
export type Goal = (typeof GOALS)[number]
export type Facility = (typeof FACILITIES)[number]
export type ShotCategory = (typeof SHOT_CATEGORIES)[number]
export type CaptureMode = (typeof CAPTURE_MODES)[number]

export const CAPTURE_MODE_LABELS: Record<CaptureMode, { title: string; subtitle: string }> = {
  just_track: {
    title: 'Just track my round',
    subtitle: 'Score + GPS distances. Fastest — tap where the ball is, keep moving.',
  },
  track_patterns: {
    title: 'Track shot patterns',
    subtitle: 'Set an aim per shot to build your dispersion data.',
  },
}

// LegacyPuttResultKey mirrors LegacyPuttResult in types.ts (which can't
// import from this file without a cycle); the union duplication locks
// PUTT_RESULT_LABELS to the exact set the DB enum allows. Adding a new
// value without its label is a compile error — the previous
// Record<string, string> typing silently rendered the raw enum value
// when a key was missing.
type LegacyPuttResultKey =
  | 'made'
  | 'short'
  | 'long'
  | 'missed_left'
  | 'missed_right'

export const PUTT_RESULT_LABELS: Record<LegacyPuttResultKey, string> = {
  made: 'Made',
  short: 'Short',
  long: 'Long',
  missed_left: 'Missed left',
  missed_right: 'Missed right',
}

// The putt miss keys (#1873): where a missed putt stopped, from the hole, as
// the player looked at it from the ball. "Past" is the stored 'long'. Both apps
// label both rows "Stopped" and show the caption under them.
export const PUTT_MISS_ROW_LABEL = 'Stopped'
export const PUTT_MISS_CAPTION =
  'Where it stopped, as you looked at the hole from your ball. Leave a row blank if that part was good.'
export const PUTT_MISS_DISTANCE_OPTIONS: readonly { value: PuttDistanceResult; label: string; accessibilityLabel: string }[] = [
  { value: 'short', label: 'Short', accessibilityLabel: 'Stopped short of the hole' },
  { value: 'long', label: 'Past', accessibilityLabel: 'Stopped past the hole' },
]
export const PUTT_MISS_DIRECTION_OPTIONS: readonly { value: PuttDirectionResult; label: string; accessibilityLabel: string }[] = [
  { value: 'left', label: 'Left of the hole', accessibilityLabel: 'Stopped left of the hole' },
  { value: 'right', label: 'Right of the hole', accessibilityLabel: 'Stopped right of the hole' },
]

export const SHOT_RESULT_LABELS: Record<ShotResult, string> = {
  solid: 'Solid',
  push_right: 'Push right',
  pull_left: 'Pull left',
  fat: 'Fat',
  thin: 'Thin',
  shank: 'Shank',
  topped: 'Topped',
  penalty: 'Penalty',
  ob: 'OB',
}

export const SHOT_CONTACT_LABELS: Record<ShotContact, string> = {
  solid: 'Solid',
  fat: 'Fat',
  thin: 'Thin',
  topped: 'Topped',
  shank: 'Shank',
}

export const SHOT_SHAPE_LABELS: Record<ShotShape, string> = {
  hook: 'Hook',
  draw: 'Draw',
  straight: 'Straight',
  fade: 'Fade',
  slice: 'Slice',
}

export const SHOT_START_LINE_LABELS: Record<ShotStartLine, string> = {
  pull: 'Pull',
  on_line: 'On line',
  push: 'Push',
}

export const LIE_TYPE_LABELS: Record<LieType, string> = {
  tee: 'Tee',
  fairway: 'Fairway',
  rough: 'Rough',
  sand: 'Sand',
  fringe: 'Fringe',
  recovery: 'Recovery',
  green: 'Green',
}

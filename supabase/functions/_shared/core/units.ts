// Geo + unit primitives shared across web, mobile, and packages/core.
// All shot-distance / lateral-miss / proximity math goes through these so
// the conversion factors don't drift. Storage stays canonical (yards on
// land, feet on the green); display conversion is the caller's job.

import type { DistanceUnit } from './types.ts'

export const YARDS_TO_METERS = 0.9144
export const METERS_TO_YARDS = 1.09361
export const FEET_PER_YARD = 3
export const FEET_TO_YARDS = 0.333333
export const FEET_TO_METERS = 0.3048
export const FEET_TO_CM = 30.48

// A putt's aim offset: inches left (−) or right (+) of the hole on the green
// diagram, stored as aim_offset_yards to 0.1 yd.
// The most break either app lets a player enter, typed or dragged (10 ft:
// steep greens need several feet).
export const MAX_PUTT_BREAK_INCHES = 120

export function aimOffsetInchesToYards(inches: number): number {
  return Math.round((inches / 36) * 10) / 10
}

export function toRadians(deg: number): number {
  return (deg * Math.PI) / 180
}

export function haversineYards(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000
  const φ1 = toRadians(lat1)
  const φ2 = toRadians(lat2)
  const Δφ = toRadians(lat2 - lat1)
  const Δλ = toRadians(lng2 - lng1)
  const a =
    Math.sin(Δφ / 2) ** 2 +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2
  const meters = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return meters * METERS_TO_YARDS
}

// Initial great-circle bearing from point 1 to point 2, in degrees
// clockwise from North, normalized to [0, 360). Used to orient the
// shot-pattern dispersion overlay along the origin→target line.
export function bearingDegrees(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const φ1 = toRadians(lat1)
  const φ2 = toRadians(lat2)
  const Δλ = toRadians(lng2 - lng1)
  const y = Math.sin(Δλ) * Math.cos(φ2)
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ)
  const θ = Math.atan2(y, x)
  return ((θ * 180) / Math.PI + 360) % 360
}

// The share card prints tenths (decimals = 1).
export function formatSG(n: number, decimals = 2): string {
  // Round BEFORE picking the sign so a value that rounds to zero
  // (e.g. -0.004) renders "0.00", not a signed "-0.00" (#672). Number()
  // collapses the rounded -0.00 to 0, and (-0).toFixed(2) drops the sign.
  const rounded = Number(n.toFixed(decimals))
  // U+2212, the typographic minus, as formatToPar prints.
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : ''
  return `${sign}${Math.abs(rounded).toFixed(decimals)}`
}

// An SG chart axis tick, signed as formatSG prints ('+2', '−1.5', '0') with
// only the decimals the tick has: '+2.00' on an axis reads as a value.
export function formatSGTick(v: number): string {
  const decimals = Number.isInteger(v) ? 0 : Number.isInteger(Math.round(v * 1000) / 100) ? 1 : 2
  return formatSG(v, decimals)
}

// A true minus sign (U+2212), not a hyphen, as the scorecard prints it.
export function formatToPar(diff: number): string {
  if (diff === 0) return 'E'
  return diff > 0 ? `+${diff}` : `−${-diff}`
}

// Shot distances: yards under 'yards' mode, metres under 'meters'. Caller
// picks decimals (default 0 = whole units, the live-round display default).
export function formatDistance(yards: number, unit: DistanceUnit, decimals = 0): string {
  if (!Number.isFinite(yards)) return '—'
  if (unit === 'meters') {
    return (yards * YARDS_TO_METERS).toFixed(decimals) + ' m'
  }
  return yards.toFixed(decimals) + ' yd'
}

// A distance typed in the player's unit, as the whole yards shots store
// (`distance_to_target` is an int column).
export function wholeYardsFrom(n: number, unit: DistanceUnit): number {
  return Math.round(unit === 'meters' ? n / YARDS_TO_METERS : n)
}

// Putt distances: feet primary in 'yards' mode, metres primary in
// 'meters' mode. Switches to a smaller unit below the threshold so a
// 9-inch tap-in doesn't render as "0 ft" or "0 m" — inches under 1 ft
// (yards) and centimetres under 1 m (meters).
export function formatPuttDistance(feet: number, unit: DistanceUnit): string {
  if (!Number.isFinite(feet)) return '—'
  if (unit === 'meters') {
    const meters = feet * FEET_TO_METERS
    if (meters < 1) return Math.round(feet * FEET_TO_CM) + ' cm'
    return meters.toFixed(1) + ' m'
  }
  if (feet < 1) return Math.round(feet * 12) + ' in'
  return Math.round(feet) + ' ft'
}

// Signed putt offsets (putter pattern lateral / distance bias, #923). Formats
// the magnitude first and signs only a non-zero result, so a value that
// rounds away reads "0 in", not "-0 in" (same rule as formatSG, #672).
export function formatSignedPuttDistance(feet: number, unit: DistanceUnit): string {
  const magnitude = formatPuttDistance(Math.abs(feet), unit)
  return feet < 0 && /[1-9]/.test(magnitude) ? `-${magnitude}` : magnitude
}

// Today's date as YYYY-MM-DD in the player's LOCAL timezone. The naive
// `new Date().toISOString().slice(0, 10)` returns UTC, which records the
// wrong date for evening play in any timezone west of UTC (after ~7 pm
// CST a round logs as tomorrow). rounds.played_at is a `date` column in
// the DB so we want the local calendar date, not the UTC one.
export function todayLocalDate(): string {
  const d = new Date()
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}

// Parses a DB `date` ('YYYY-MM-DD', e.g. rounds.played_at) as LOCAL midnight.
// `new Date('YYYY-MM-DD')` reads it as UTC, which shows as the previous day
// west of Greenwich (#914). A full timestamp parses as usual; junk gives an
// Invalid Date.
export function parseLocalDate(value: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// A round's date as both apps print it (#1732): 'list' = "Nov 27" in the round
// lists, 'header' = "Fri, Oct 9" on the round itself. Either adds ", 2025" when
// the round isn't from this year. Junk comes back as given.
export function formatPlayedDate(value: string, form: 'list' | 'header' = 'list', now: Date = new Date()): string {
  const d = parseLocalDate(value)
  if (Number.isNaN(d.getTime())) return value
  const day = `${MONTHS[d.getMonth()]} ${d.getDate()}`
  const text = form === 'header' ? `${DAYS[d.getDay()]}, ${day}` : day
  return d.getFullYear() === now.getFullYear() ? text : `${text}, ${d.getFullYear()}`
}

// One month of the played-date calendar (#1912): a blank for each day before
// the 1st (weeks start Sunday), then each day as 'YYYY-MM-DD'. month0 is 0-11.
export function calendarMonthCells(year: number, month0: number): (string | null)[] {
  const lead = new Date(year, month0, 1).getDay()
  const days = new Date(year, month0 + 1, 0).getDate()
  const ym = `${year}-${String(month0 + 1).padStart(2, '0')}`
  return [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`),
  ]
}

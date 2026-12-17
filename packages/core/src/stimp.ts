// Stimp (#1873), stimpmeter feet. Course stimp = rounds.green_stimp, the
// reading the course posts for the day. This green = hole_scores.green_stimp,
// that hole's green's own reading; it wins. Both are typed, prefilled (10, or
// the course stimp for a green) and stored only once the player changes them.
import type { GreenSpeed } from './types'

/** The prefill when nothing better is known: a typical green. */
export const STIMP_DEFAULT = 10
// The columns' bounds (0076).
export const STIMP_MIN = 5
export const STIMP_MAX = 16

export const STIMP_RANGE_MESSAGE = `A stimp from ${STIMP_MIN} to ${STIMP_MAX} feet.`

// Same words on web and mobile.
export const COURSE_STIMP_LABEL = 'Course stimp, in feet'
export const COURSE_STIMP_CAPTION = 'The stimp the course posts for the day, if you know it. Leave it at 10 otherwise.'
export const THIS_GREEN_LABEL = 'This green’s stimp, in feet'
export const THIS_GREEN_CAPTION = 'Only if this green rolled faster or slower than the course.'

/** A typed stimp: empty = none (null); otherwise feet within 5–16, to 0.1. A comma decimal reads as a point. */
export function parseStimp(text: string): { ok: true; value: number | null } | { ok: false } {
  const t = text.trim().replace(',', '.')
  if (t === '') return { ok: true, value: null }
  const n = Number(t)
  if (!Number.isFinite(n) || n < STIMP_MIN || n > STIMP_MAX) return { ok: false }
  return { ok: true, value: Math.round(n * 10) / 10 }
}

/** "11", "10.5". */
export function formatStimp(stimp: number): string {
  return Number.isInteger(stimp) ? String(stimp) : stimp.toFixed(1)
}

/** The round's meta line part, "Stimp 11"; null when not entered. */
export function stimpMeta(stimp: number | null | undefined): string | null {
  return stimp == null ? null : `Stimp ${formatStimp(stimp)}`
}

/** A putt's green speed as a range of stimp readings, and where it came from. */
export interface StimpRange {
  lo: number
  mid: number
  hi: number
  source: 'hole' | 'round' | 'putt' | 'default'
}

const clamp = (v: number) => Math.min(STIMP_MAX, Math.max(STIMP_MIN, v))
const range = (mid: number, half: number, source: StimpRange['source']): StimpRange => {
  const m = clamp(mid)
  return { lo: clamp(m - half), mid: m, hi: clamp(m + half), source }
}

// Older putts' slow / medium / fast (shots.green_speed), before a green could be typed.
const LEGACY: Record<GreenSpeed, number> = { slow: 8, medium: 10, fast: 12 }

/** The speed chain (owner 2026-12-17): this green (±0.5), then the course
 *  stimp (±1), then an older putt's slow / medium / fast (8 / 10 / 12, ±2),
 *  then a typical 10 (8–12), flagged as the default. */
export function stimpFor(
  holeStimp: number | null,
  roundStimp: number | null,
  puttSpeed: GreenSpeed | null,
): StimpRange {
  if (holeStimp != null) return range(holeStimp, 0.5, 'hole')
  if (roundStimp != null) return range(roundStimp, 1, 'round')
  if (puttSpeed) return range(LEGACY[puttSpeed], 2, 'putt')
  return range(STIMP_DEFAULT, 2, 'default')
}

import { useEffect, useMemo, useState } from 'react'
import { DEFAULT_HANDICAP, FEET_PER_YARD, ballReadout, isPuttShot, type DistanceUnit } from '@oga/core'
import { getProfile } from '@oga/supabase'
import { supabase } from '../../../lib/supabase'
import { distanceYards } from '../../../lib/maps'
import type { LatLng } from '../HoleMap.types'

// The live round's ball → pin readouts: the header hero, the putt length the
// dock saves, read against the player's handicap.
export function useHeroReadout({
  userId,
  heroBall,
  pin,
  teeShot,
  unit,
  toDisplay,
  editMode,
  selected,
  puttingLive,
  holeNumber,
  shotNumber,
}: {
  userId: string | undefined
  heroBall: LatLng | null
  pin: LatLng | null | undefined
  teeShot: boolean
  unit: DistanceUnit
  toDisplay: (yards: number, decimals?: number) => string
  /** Played-hole mode: the hero reads the selected shot. */
  editMode: boolean
  selected: { lie_type: string | null; putt_distance_ft?: number | null } | undefined
  /** Live capture: the round is on the green. */
  puttingLive: boolean
  holeNumber: number
  /** The live shot the player stands at, or the picked shot in played-hole mode. */
  shotNumber: number
}) {
  const ballToPinYards = useMemo(() => {
    if (!heroBall || !pin) return null
    return distanceYards(heroBall, pin)
  }, [
    heroBall?.lat,
    heroBall?.lng,
    pin?.lat,
    pin?.lng,
  ])
  // Putt distance in feet (yards × 3). Feeds both the on-green make-% pill and the
  // persisted putt_distance_ft on Made/Missed.
  const puttDistanceFt =
    ballToPinYards != null ? Math.round(ballToPinYards * FEET_PER_YARD) : null

  // Handicap for the live expected-strokes / SG readouts. Read once from the
  // canonical profiles.handicap_index (player-entered, refined by the web
  // round-complete recompute); falls back to DEFAULT_HANDICAP until it loads
  // or if unset. NOTE: mobile does not yet recompute the index after rounds —
  // it consumes whatever web/onboarding last wrote.
  const [handicap, setHandicap] = useState(DEFAULT_HANDICAP)
  useEffect(() => {
    if (!userId) return
    let active = true
    getProfile(supabase, userId).then(({ data }) => {
      if (!active) return
      const idx = (data as { handicap_index?: number | null } | null)?.handicap_index
      if (idx != null) setHandicap(idx)
    })
    return () => {
      active = false
    }
  }, [userId])

  // Header hero (§3): ball → pin with one decimal, in feet (or metres) while
  // putting, plus expected strokes to hole out from there.
  // In played-hole mode, whether the selected shot is a putt (its lie), so a putt reads in feet.
  const putting = editMode ? isPuttShot(selected?.lie_type ?? null) : puttingLive
  // A putt reads its saved length first (played-hole mode); a putt being played has none yet.
  const savedPuttFt = editMode ? selected?.putt_distance_ft ?? null : null
  const hero = useMemo(
    () => ballReadout({ toPinYards: ballToPinYards, putt: putting, savedPuttFt, teeShot, handicap }),
    [ballToPinYards, putting, savedPuttFt, teeShot, handicap],
  )
  const heroDistance = useMemo(() => {
    if (!hero) return null
    const text =
      hero.puttFt != null
        ? unit !== 'meters' ? `${hero.puttFt.toFixed(1)} ft` : toDisplay(hero.puttFt / FEET_PER_YARD, 1)
        : toDisplay(hero.yards!, 1)
    const [value = '', u = ''] = text.split(' ')
    return { value, unit: u }
  }, [hero, unit, toDisplay])
  // LIV-08: the hero rolls over only on a discrete event (a Mark moves the
  // shot on, a hole change, a picked shot), never on GPS jitter.
  const heroRollKey = `${holeNumber}:${shotNumber}`
  return { ballToPinYards, puttDistanceFt, hero, heroDistance, heroRollKey }
}

import { useEffect, useMemo, useState } from 'react'
import { DEFAULT_HANDICAP, FEET_PER_YARD, ballReadout, isPuttShot, type DistanceUnit } from '@oga/core'
import { getProfile } from '@oga/supabase'
import { supabase } from '../../../lib/supabase'
import { offlineKeys, readCache } from '../../../lib/offlineCache'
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
  // or if unset (null here, so the hero caption says so). NOTE: mobile does not yet recompute the index after rounds —
  // it consumes whatever web/onboarding last wrote.
  // Without signal the fetch fails (or first waits out auth's refresh), so the
  // profile Home last saved on this phone answers first; the fetch, if it
  // lands, wins (#1850).
  const [handicap, setHandicap] = useState<number | null>(null)
  useEffect(() => {
    if (!userId) return
    let active = true
    let fetched = false
    const read = (data: unknown) => (data as { handicap_index?: number | null } | null)?.handicap_index
    readCache<unknown>(offlineKeys.homeProfile(userId)).then((saved) => {
      const idx = read(saved)
      if (active && !fetched && idx != null) setHandicap(idx)
    })
    getProfile(supabase, userId).then(({ data, error }) => {
      if (!active || error) return
      fetched = true
      setHandicap(read(data) ?? null)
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
    () => ballReadout({ toPinYards: ballToPinYards, putt: putting, savedPuttFt, teeShot, handicap: handicap ?? DEFAULT_HANDICAP }),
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
  return { ballToPinYards, puttDistanceFt, hero, heroDistance, handicap }
}

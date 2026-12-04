// Wind for the live round (#462): one Open-Meteo forecast per round (the past
// hour and the next 8), saved on the phone so it keeps working without signal;
// the hour in force is picked again every minute. Fetched again only when the
// saved one is over 3 hours old. Core does the reading (core/wind).
import { useEffect, useState } from 'react'
import { openMeteoWindUrl, windForecastFromOpenMeteo, windNow, type WindHour } from '@oga/core'
import { offlineKeys, readCache, writeCache } from '../lib/offlineCache'

const REFETCH_MS = 3 * 3_600_000

export function useWind(
  userId: string | undefined,
  roundId: string | undefined,
  at: { lat: number; lng: number } | null,
): WindHour | null {
  const [hours, setHours] = useState<WindHour[]>([])
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])
  // Two decimals (~1 km): a new hole on the same course doesn't ask again.
  const lat = at ? at.lat.toFixed(2) : null
  const lng = at ? at.lng.toFixed(2) : null
  useEffect(() => {
    if (!userId || !roundId || lat == null || lng == null) return
    let live = true
    const key = offlineKeys.wind(userId, roundId)
    const ctrl = new AbortController()
    let giveUp: ReturnType<typeof setTimeout> | undefined
    ;(async () => {
      const saved = await readCache<{ fetchedAt: number; hours: WindHour[] }>(key)
      if (saved && live) setHours(saved.hours)
      if (saved && Date.now() - saved.fetchedAt < REFETCH_MS) return
      giveUp = setTimeout(() => ctrl.abort(), 10_000)
      try {
        const res = await fetch(openMeteoWindUrl(Number(lat), Number(lng)), { signal: ctrl.signal })
        if (!res.ok) return
        const fresh = windForecastFromOpenMeteo(await res.json())
        if (!fresh.length) return
        await writeCache(key, { fetchedAt: Date.now(), hours: fresh })
        if (live) setHours(fresh)
      } catch {
        // No signal or a slow answer: the saved forecast (if any) stands.
      } finally {
        clearTimeout(giveUp)
      }
    })()
    return () => {
      live = false
      clearTimeout(giveUp)
      ctrl.abort()
    }
  }, [userId, roundId, lat, lng])
  return windNow(hours, now)
}

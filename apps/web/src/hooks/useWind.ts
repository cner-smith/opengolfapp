// Wind for a round in progress (#462), as the app: one Open-Meteo forecast (the
// past hour and the next 8) kept for 3 hours, the hour in force picked every
// minute. Core does the reading (core/wind).
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { openMeteoWindUrl, windForecastFromOpenMeteo, windNow, type WindHour } from '@oga/core'

export function useWind(enabled: boolean, lat: number | null | undefined, lng: number | null | undefined): WindHour | null {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!enabled) return
    const id = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [enabled])
  // Two decimals (~1 km) is all a forecast needs, and all we send.
  const at = lat != null && lng != null ? ([Number(lat.toFixed(2)), Number(lng.toFixed(2))] as const) : null
  const q = useQuery({
    queryKey: ['wind', at?.[0], at?.[1]],
    enabled: enabled && at != null,
    staleTime: 3 * 3_600_000,
    retry: 1,
    queryFn: async ({ signal }) => {
      const res = await fetch(openMeteoWindUrl(at![0], at![1]), { signal })
      if (!res.ok) throw new Error(`wind ${res.status}`)
      return windForecastFromOpenMeteo(await res.json())
    },
  })
  return enabled ? windNow(q.data ?? [], now) : null
}

// Wind on the live round (#462): a measurement, never advice. Open-Meteo
// (free, no key; "Weather data by Open-Meteo.com" next to the readout) is read
// once when the round opens — the past hour and the next 8 — and the phone
// picks the current hour locally, so it keeps working without signal.
import type { DistanceUnit } from './types'

export interface WindHour {
  /** Start of the hour, ms. */
  at: number
  speedKmh: number
  gustKmh: number | null
  /** Where the wind comes FROM, degrees clockwise from north (as forecasts give it). */
  fromDeg: number
}

const HOUR_MS = 3_600_000
const KMH_TO_MPH = 0.621371

/** The request: ~1 km of location (2 decimals) is all a forecast needs. */
export function openMeteoWindUrl(lat: number, lng: number): string {
  return (
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lng.toFixed(2)}` +
    '&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=kmh&timeformat=unixtime' +
    '&past_hours=1&forecast_hours=8'
  )
}

/** Open-Meteo's hourly arrays (unix seconds, km/h, degrees) as hours; anything malformed reads as no forecast. */
export function windForecastFromOpenMeteo(json: unknown): WindHour[] {
  const h = (json as { hourly?: unknown } | null)?.hourly as
    | { time?: unknown; wind_speed_10m?: unknown; wind_direction_10m?: unknown; wind_gusts_10m?: unknown }
    | undefined
  if (!h || typeof h !== 'object' || !Array.isArray(h.time)) return []
  const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
  const speed = arr(h.wind_speed_10m)
  const dir = arr(h.wind_direction_10m)
  const gust = arr(h.wind_gusts_10m)
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const out: WindHour[] = []
  h.time.forEach((t, i) => {
    const at = num(t)
    const s = num(speed[i])
    const d = num(dir[i])
    if (at == null || s == null || d == null) return
    out.push({ at: at * 1000, speedKmh: s, gustKmh: num(gust[i]), fromDeg: d })
  })
  return out
}

/** The hour in force at `nowMs`: the latest one already started, or the first if it starts within the hour.
 *  Nothing once the forecast has run out (its last hour ended over an hour ago). */
export function windNow(hours: WindHour[], nowMs: number): WindHour | null {
  let cur: WindHour | null = null
  for (const w of hours) if (w.at <= nowMs && (!cur || w.at > cur.at)) cur = w
  if (cur) return nowMs - cur.at <= HOUR_MS ? cur : null
  const first = hours.reduce<WindHour | null>((a, w) => (!a || w.at < a.at ? w : a), null)
  return first && first.at - nowMs <= HOUR_MS ? first : null
}

/** Screen rotation (degrees clockwise) of an arrow pointing where the wind blows, with the hole
 *  (bearing `holeBearingDeg`) running up the screen. */
export function windArrowDeg(fromDeg: number, holeBearingDeg: number): number {
  return (((fromDeg + 180 - holeBearingDeg) % 360) + 360) % 360
}

/** "14 mph" with yards, "23 km/h" with metres. */
export function windSpeedText(kmh: number, unit: DistanceUnit): string {
  return unit === 'meters' ? `${Math.round(kmh)} km/h` : `${Math.round(kmh * KMH_TO_MPH)} mph`
}

/** The gust as speed text, only when it runs more than 3 km/h over the wind; else null. */
export function windGustText(wind: Pick<WindHour, 'speedKmh' | 'gustKmh'>, unit: DistanceUnit): string | null {
  return wind.gustKmh != null && wind.gustKmh > wind.speedKmh + 3 ? windSpeedText(wind.gustKmh, unit) : null
}

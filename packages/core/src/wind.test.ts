import { describe, expect, it } from 'vitest'
import { openMeteoWindUrl, windArrowDeg, windForecastFromOpenMeteo, windGustText, windNow, windSpeedText } from './wind'

// A trimmed real response (Hilton Head, 2026-11-30): unix seconds, km/h, degrees FROM.
const SAMPLE = {
  hourly: {
    time: [1796014800, 1796018400, 1796022000],
    wind_speed_10m: [22.7, 25.0, 26.2],
    wind_direction_10m: [190, 205, 206],
    wind_gusts_10m: [40.3, 42.5, null],
  },
}

describe('windForecastFromOpenMeteo', () => {
  it('reads each hour as ms, km/h and the direction the wind comes from', () => {
    const f = windForecastFromOpenMeteo(SAMPLE)
    expect(f).toEqual([
      { at: 1796014800000, speedKmh: 22.7, gustKmh: 40.3, fromDeg: 190 },
      { at: 1796018400000, speedKmh: 25.0, gustKmh: 42.5, fromDeg: 205 },
      { at: 1796022000000, speedKmh: 26.2, gustKmh: null, fromDeg: 206 },
    ])
  })
  it('drops hours with no speed or direction, and reads garbage as no forecast', () => {
    expect(windForecastFromOpenMeteo({ hourly: { time: [1, 2], wind_speed_10m: [null, 5], wind_direction_10m: [10, 20] } })).toEqual([
      { at: 2000, speedKmh: 5, gustKmh: null, fromDeg: 20 },
    ])
    expect(windForecastFromOpenMeteo(null)).toEqual([])
    expect(windForecastFromOpenMeteo({ hourly: 'x' })).toEqual([])
  })
})

describe('windNow', () => {
  const f = windForecastFromOpenMeteo(SAMPLE)
  const h = 3_600_000
  it('is the latest hour already started', () => {
    expect(windNow(f, 1796018400000 + 20 * 60_000)?.fromDeg).toBe(205)
    expect(windNow(f, 1796018400000)?.fromDeg).toBe(205)
  })
  it('takes the first hour when the forecast starts just ahead of now', () => {
    expect(windNow(f, 1796014800000 - 10 * 60_000)?.fromDeg).toBe(190)
  })
  it('is nothing once the last hour is over an hour old, or before a forecast that starts later', () => {
    expect(windNow(f, 1796022000000 + h + 1)).toBeNull()
    expect(windNow(f, 1796014800000 - h - 1)).toBeNull()
    expect(windNow([], 0)).toBeNull()
  })
})

describe('windArrowDeg', () => {
  // The hole runs up the screen along its bearing; the arrow points where the wind blows TO.
  it('points down the screen for wind straight into the player', () => {
    // Hole due north (0); wind FROM the north blows south, toward the player.
    expect(windArrowDeg(0, 0)).toBe(180)
  })
  it('points up the screen for wind straight down the hole', () => {
    expect(windArrowDeg(180, 0)).toBe(0)
  })
  it('turns with the hole: east-running hole, wind from the south blows left to right', () => {
    // Hole bearing 90 (east is up). Wind from 180 blows to 0 (north) = screen left.
    expect(windArrowDeg(180, 90)).toBe(270)
  })
})

describe('windSpeedText', () => {
  it('reads mph with yards and km/h with metres, rounded', () => {
    expect(windSpeedText(22.7, 'yards')).toBe('14 mph')
    expect(windSpeedText(22.7, 'meters')).toBe('23 km/h')
  })
})

describe('windGustText', () => {
  it('shows gusts only when they run more than 3 km/h over the speed', () => {
    expect(windGustText({ speedKmh: 20, gustKmh: 23 }, 'yards')).toBeNull()
    expect(windGustText({ speedKmh: 20, gustKmh: 23.5 }, 'meters')).toBe('24 km/h')
    expect(windGustText({ speedKmh: 19.3, gustKmh: 30.6 }, 'yards')).toBe('19 mph')
  })
  it('has nothing to show without a gust reading', () => {
    expect(windGustText({ speedKmh: 20, gustKmh: null }, 'yards')).toBeNull()
  })
})

describe('openMeteoWindUrl', () => {
  it('asks for the past hour and the next 8, unix time, km/h, rounded to ~1 km', () => {
    expect(openMeteoWindUrl(32.22961, -80.72688)).toBe(
      'https://api.open-meteo.com/v1/forecast?latitude=32.23&longitude=-80.73&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=kmh&timeformat=unixtime&past_hours=1&forecast_hours=8',
    )
  })
})

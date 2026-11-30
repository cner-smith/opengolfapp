// The wind on the live map (#462), as the app's: a quiet glass key at the map's
// top right. A small dial: the arrow points where the wind blows on the map as
// it's turned (it follows the map's bearing) and a red N rides the rim where
// north is. The speed and gusts beside it, and Open-Meteo's credit.
// A measurement, never advice.
import { useEffect, useState, type MutableRefObject } from 'react'
import type mapboxgl from 'mapbox-gl'
import { windArrowDeg, windSpeedText, type WindHour } from '@oga/core'
import { useUnits } from '../../../hooks/useUnits'
import { P } from './PaperChrome'

export function WindKey({ mapRef, wind }: { mapRef: MutableRefObject<mapboxgl.Map | null>; wind: WindHour }) {
  const { unit } = useUnits()
  const [bearing, setBearing] = useState(() => mapRef.current?.getBearing() ?? 0)
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const on = () => setBearing(map.getBearing())
    on()
    map.on('rotate', on)
    return () => {
      map.off('rotate', on)
    }
  }, [mapRef])
  const speed = windSpeedText(wind.speedKmh, unit)
  const gust = wind.gustKmh != null && wind.gustKmh > wind.speedKmh + 3 ? windSpeedText(wind.gustKmh, unit) : null
  return (
    <div
      role="img"
      aria-label={`Wind ${speed}${gust ? `, gusts ${gust}` : ''}. Weather data by Open-Meteo.com`}
      style={{ position: 'absolute', top: 44, right: 10, zIndex: 5, pointerEvents: 'none', display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 2,
          padding: '0 1px 0 7px',
          borderRadius: 3,
          background: 'rgba(251,248,241,0.5)',
          border: '0.75px solid rgba(28,33,28,0.45)',
        }}
      >
        <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15 }}>
          <span style={{ fontFamily: 'Epilogue, system-ui, sans-serif', fontWeight: 700, fontSize: 12, color: P.ink }}>{speed}</span>
          {gust && <span style={{ fontFamily: 'Epilogue, system-ui, sans-serif', fontSize: 10, color: P.inkDim }}>gusts {gust.split(' ')[0]}</span>}
        </span>
        <svg width="39" height="39" viewBox="-19.5 -19.5 39 39" aria-hidden="true">
          <circle r="14" fill="none" stroke={P.inkDim} strokeWidth="0.75" />
          <g transform={`rotate(${windArrowDeg(wind.fromDeg, bearing)})`}>
            <path d="M0 -7 L5 -1 H1.6 V7 H-1.6 V-1 H-5 Z" fill={P.ink} />
          </g>
          <g transform={`rotate(${-bearing}) translate(0 -14) rotate(${bearing})`}>
            <circle r="5.5" fill={P.neg} />
            <text y="2.6" textAnchor="middle" fontFamily="Epilogue, system-ui, sans-serif" fontWeight="700" fontSize="7" fill={P.raised}>N</text>
          </g>
        </svg>
      </div>
      <a
        href="https://open-meteo.com/"
        target="_blank"
        rel="noreferrer"
        style={{ pointerEvents: 'auto', marginTop: 2, fontFamily: 'Epilogue, system-ui, sans-serif', fontSize: 9, lineHeight: 1.15, textAlign: 'right', color: '#F2EEE5', textShadow: '0 0 2px rgba(0,0,0,0.7)', textDecoration: 'none' }}
      >
        Weather data by
        <br />
        Open-Meteo.com
      </a>
    </div>
  )
}

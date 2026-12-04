import { useEffect, useRef, useState, type CSSProperties, type MutableRefObject } from 'react'
import { bunkerSpan, bunkerTagSize, bunkerTagSpot, pinToBunkers, sandStipple, type DistanceUnit, type GeoPoint, type TagSide } from '@oga/core'
import { mapboxgl } from '../../../lib/mapbox'
import { P } from '../map/PaperChrome'

// Greenside bunkers (#457, owner picks on #457, as the app): A sand under the
// green on the view's paper, B each bunker outlined on the map with its near–far
// distance from the ball, C (off by default) paces from the pin to each bunker.
// Geometry is core's (bunkers.ts); this file only draws. Measurements only.

export const SAND = '#EADCB8'
type Xy = [number, number]

const r3 = (n: number) => Math.round(n * 1000) / 1000
const pathOf = (ring: Xy[]) => `M${ring.map(([x, y]) => `${r3(x)} ${r3(y)}`).join(' L')} Z`

/** A: the sand, drawn under the green. Rings are already softened and in the drawing's units; `px` = one screen pixel. */
export function SandOnPaper({ rings, px }: { rings: Xy[][]; px: number }) {
  return (
    <g data-testid="green-sand">
      {rings.map((ring, i) => (
        <g key={i}>
          <path d={pathOf(ring)} fill={SAND} />
          <path d={sandStipple(ring, 3.7 * px, 0.5 * px)} fill={P.graphite} fillOpacity={0.55} />
          <path d={pathOf(ring)} fill="none" stroke={P.ink} strokeOpacity={0.75} strokeWidth={px} strokeLinejoin="round" />
        </g>
      ))}
    </g>
  )
}

const serif: CSSProperties = { fontFamily: 'var(--caddie-serif)', fontStyle: 'italic', fontWeight: 500 }

/** C: a dashed leg from the pin to the nearest edge of each bunker within 30 paces, live as the flag moves. */
export function PinToSand({ pin, bunkers, svg, px }: { pin: GeoPoint; bunkers: GeoPoint[][]; svg: (q: GeoPoint) => Xy; px: number }) {
  const [x0, y0] = svg(pin)
  return (
    <g data-testid="green-bunker-paces">
      {pinToBunkers(pin, bunkers).map(({ to, paces }, i) => {
        const [x1, y1] = svg(to)
        const len = Math.hypot(x1 - x0, y1 - y0) || 1
        const [nx, ny] = [(x1 - x0) / len, (y1 - y0) / len]
        // The figure on a paper plate past the leg's middle, clear of the flag.
        const lx = x0 + (x1 - x0) * 0.72
        const ly = y0 + (y1 - y0) * 0.72
        const label = String(paces)
        const w = (label.length > 1 ? 24 : 16) * px
        return (
          <g key={i}>
            <line x1={x0} y1={y0} x2={x1} y2={y1} stroke={P.raised} strokeOpacity={0.85} strokeWidth={2.8 * px} strokeLinecap="round" />
            <line x1={x0} y1={y0} x2={x1} y2={y1} stroke={P.ink} strokeWidth={0.9 * px} strokeDasharray={`${2.5 * px} ${2 * px}`} />
            <line x1={x1 - ny * 4 * px} y1={y1 + nx * 4 * px} x2={x1 + ny * 4 * px} y2={y1 - nx * 4 * px} stroke={P.ink} strokeWidth={1.4 * px} />
            <rect x={lx - w / 2} y={ly - 9 * px} width={w} height={17 * px} rx={2 * px} fill={P.raised} stroke={P.ink} strokeWidth={px} />
            <text x={lx} y={ly + 4.5 * px} textAnchor="middle" style={{ ...serif, fontSize: 13 * px }} fill={P.ink}>
              {label}
            </text>
          </g>
        )
      })}
    </g>
  )
}

// B on the map: an ink halo under a sand line, and a paper tag per bunker on the
// side core's bunkerTagSpot picks (the app's anchors as Mapbox anchors + core
// tagBox's gap). The wayfinder (RoundMap) hides or nudges each tag off the
// chrome and itself, through `TagMarker`.
const LAYERS = ['green-bunkers-halo', 'green-bunkers-line']
const SOURCE = 'green-bunkers'
const TAG_ANCHOR: Record<TagSide, { anchor: 'left' | 'right' | 'top' | 'bottom'; offset: [number, number] }> = {
  right: { anchor: 'left', offset: [4, 0] },
  left: { anchor: 'right', offset: [-4, 0] },
  long: { anchor: 'bottom', offset: [0, -3] },
  short: { anchor: 'top', offset: [0, 3] },
}

/** A drawn tag, for the wayfinder to place: its marker, bunker point, side and core's size. */
export interface TagMarker {
  marker: mapboxgl.Marker
  at: GeoPoint
  side: TagSide
  size: { width: number; height: number }
  offset: [number, number]
}

function makeTag(near: number, far: number): HTMLElement {
  const el = document.createElement('div')
  el.dataset.testid = 'bunker-tag'
  el.style.cssText = [
    'pointer-events:none',
    `background:${P.raised}`,
    `border:1px solid ${P.ink}`,
    'border-radius:3px',
    'box-shadow:2px 2px 0 rgba(28,33,28,.55)',
    'padding:0 5px 1px',
    'font-family:Fraunces, Georgia, serif',
    'font-style:italic',
    'font-weight:500',
    'font-size:13px',
    'line-height:17px',
    `color:${P.ink}`,
    'white-space:nowrap',
  ].join(';')
  const dash = document.createElement('span')
  dash.style.color = P.inkDim
  dash.textContent = '–'
  el.append(String(near), dash, String(far))
  return el
}

/** Draws B. Never moves the camera. */
export function useBunkerLayers({
  mapRef,
  mapLoaded,
  bunkers,
  show,
  ball,
  greenMiddle,
  unit,
  held,
}: {
  mapRef: MutableRefObject<mapboxgl.Map | null>
  mapLoaded: boolean
  /** Softened rings. */
  bunkers: GeoPoint[][]
  show: boolean
  /** Tags only when there's a ball; the outlines without one. */
  ball: GeoPoint | null
  greenMiddle: GeoPoint | null
  unit: DistanceUnit
  /** The green view's flag is held: hidden like the other green effects (#1385), back on release. */
  held: boolean
}) {
  const heldRef = useRef(held)
  heldRef.current = held
  const markersRef = useRef<mapboxgl.Marker[]>([])
  const [tags, setTags] = useState<TagMarker[]>([])
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapLoaded || !show || bunkers.length === 0) return
    const data: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: bunkers.map((b) => ({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: [...b, b[0]!].map((q) => [q.lng, q.lat]) },
      })),
    }
    map.addSource(SOURCE, { type: 'geojson', data })
    map.addLayer({
      id: LAYERS[0]!,
      type: 'line',
      source: SOURCE,
      layout: { 'line-join': 'round' },
      paint: { 'line-color': P.ink, 'line-opacity': 0.55, 'line-width': 3.4 },
    })
    map.addLayer({
      id: LAYERS[1]!,
      type: 'line',
      source: SOURCE,
      layout: { 'line-join': 'round' },
      paint: { 'line-color': SAND, 'line-width': 1.8 },
    })
    if (heldRef.current) for (const id of LAYERS) map.setLayoutProperty(id, 'visibility', 'none')
    return () => {
      // The map may be gone already (unmount removes it first).
      if (mapRef.current !== map) return
      for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id)
      if (map.getSource(SOURCE)) map.removeSource(SOURCE)
    }
  }, [mapRef, mapLoaded, show, bunkers])

  const ballLat = ball?.lat
  const ballLng = ball?.lng
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapLoaded || !show || ballLat == null || ballLng == null || !greenMiddle) return
    const from = { lat: ballLat, lng: ballLng }
    const drawn = bunkers.map((b): TagMarker => {
      const { near, far } = bunkerSpan(from, b, unit)
      const { at, side } = bunkerTagSpot(from, greenMiddle, b)
      const el = makeTag(near, far)
      if (heldRef.current) el.style.visibility = 'hidden'
      const marker = new mapboxgl.Marker({ element: el, ...TAG_ANCHOR[side] }).setLngLat([at.lng, at.lat]).addTo(map)
      return { marker, at, side, size: bunkerTagSize(near, far), offset: TAG_ANCHOR[side].offset }
    })
    const markers = drawn.map((t) => t.marker)
    markersRef.current = markers
    setTags(drawn)
    return () => {
      markers.forEach((m) => m.remove())
      markersRef.current = []
      setTags([])
    }
  }, [mapRef, mapLoaded, show, bunkers, ballLat, ballLng, greenMiddle, unit])

  // Hidden, not removed, so release shows them again without a redraw.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapLoaded) return
    for (const id of LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', held ? 'none' : 'visible')
    for (const m of markersRef.current) (m.getElement() as HTMLElement).style.visibility = held ? 'hidden' : ''
  }, [mapRef, mapLoaded, held, show, bunkers])
  return tags
}

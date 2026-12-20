import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { coneRingGeoJSON, placeAimTag, scatterGeoJSON, type GeoPoint } from '@oga/core'
import { mapboxgl, MAPBOX_TOKEN_PRESENT, createMap, fitHoleUpward } from '../../lib/mapbox'
import type { ClubDispersion } from '../../pages/rounds/hooks/useClubDispersion'

export interface Leg {
  origin: GeoPoint
  aim: GeoPoint
  club: ClubDispersion | null
}

export interface HoleStrategyMapProps {
  tee: GeoPoint
  pin: GeoPoint
  legs: Leg[]
  focusedLeg: number
  onAimChange: (legIndex: number, aim: GeoPoint) => void
  /** Fires on every move of an aim drag; onAimChange still fires on drop. */
  onAimDrag: (legIndex: number, aim: GeoPoint) => void
  /** Paper tag that rides the focused leg's aim point (#1336). */
  tag: ReactNode
}

// Fresh map for the course planner — deliberately NOT built on top of
// useMapSetup/useMapLayers (round/map/*), which are welded to live/past round
// editing state (existingShots, placedPoints, aimMode, etc). This component
// only ever renders a read-only, precomputed multi-leg plan.

// ---------------------------------------------------------------------------
// Local upsert helper (per the task brief — do not import useMapLayers.ts).
// Mirrors its add-source-once/setData-after shape, but focus dimming is
// carried as a per-feature `opacity` property (paint reads it via a `['get',
// 'opacity']` expression) rather than baked into the layer's static paint —
// that way re-focusing a leg only ever calls setData, never touches the
// layer/paint, matching "add source+layer if absent, else setData".
// ---------------------------------------------------------------------------
interface LayerSpec {
  type: 'circle' | 'fill' | 'line'
  paint?: Record<string, unknown>
  layout?: Record<string, unknown>
}

function upsert(
  map: mapboxgl.Map,
  id: string,
  data: GeoJSON.Feature | GeoJSON.FeatureCollection,
  layerSpec: LayerSpec,
): void {
  const existing = map.getSource(id) as mapboxgl.GeoJSONSource | undefined
  if (existing) {
    existing.setData(data)
    return
  }
  // tolerance 0: the default (0.375) simplification drops curve vertices (#1026).
  map.addSource(id, { type: 'geojson', data, tolerance: 0 })
  map.addLayer({ id, source: id, ...layerSpec } as mapboxgl.AnyLayer)
}

// Focused vs. dimmed opacity per overlay type — baked into feature
// properties (see upsert comment above), not layer paint.
const DOTS_OPACITY = { focused: 0.6, dimmed: 0.18 }
const CONE_OPACITY = { focused: 0.16, dimmed: 0.05 }
const AIM_MARKER_OPACITY = { focused: 1, dimmed: 0.4 }

// Colors follow DESIGN.md's "Map screens" spec (aim marker = caddie-warn fill
// / white border) plus the shot-pattern-redesign convention for overlay fills
// (white reads better than amber against fairway/rough satellite tiles — see
// useMapLayers.ts's AIM_COLOR).
const ROUTE_COLOR = '#FBF8F1'
const OVERLAY_COLOR = '#FBF8F1'
const AIM_FILL = '#A66A1F'
const AIM_BORDER = '#FBF8F1'
const PIN_COLOR = '#A33A2A'

function makeTeeDotEl(): HTMLElement {
  const el = document.createElement('div')
  el.style.cssText = [
    'width:9px',
    'height:9px',
    'border-radius:999px',
    'background:#FBF8F1',
    'border:1.5px solid rgba(28,33,28,0.55)',
    'box-shadow:0 0 0 1px rgba(255,255,255,0.25)',
    'pointer-events:none',
  ].join(';')
  el.title = 'Tee'
  return el
}

function makePinFlagEl(): HTMLElement {
  const el = document.createElement('div')
  el.style.cssText = 'width:10px;height:16px;position:relative'
  const pole = document.createElement('div')
  pole.style.cssText =
    'position:absolute;left:4px;top:0;width:2px;height:16px;background:#FBF8F1'
  const flag = document.createElement('div')
  flag.style.cssText = `position:absolute;left:6px;top:1px;width:8px;height:6px;background:${PIN_COLOR}`
  el.appendChild(pole)
  el.appendChild(flag)
  el.title = 'Pin'
  return el
}

function makeAimMarkerEl(focused: boolean): HTMLElement {
  const el = document.createElement('div')
  const opacity = focused ? AIM_MARKER_OPACITY.focused : AIM_MARKER_OPACITY.dimmed
  el.style.cssText = [
    'width:14px',
    'height:14px',
    'border-radius:999px',
    `background:${AIM_FILL}`,
    `border:2px solid ${AIM_BORDER}`,
    `opacity:${opacity}`,
    'cursor:grab',
  ].join(';')
  el.title = 'Aim — drag to adjust'
  el.setAttribute('aria-label', el.title)
  return el
}

export default function HoleStrategyMap({
  tee,
  pin,
  legs,
  focusedLeg,
  onAimChange,
  onAimDrag,
  tag,
}: HoleStrategyMapProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<mapboxgl.Map | null>(null)
  const markersRef = useRef<mapboxgl.Marker[]>([])
  const [mapLoaded, setMapLoaded] = useState(false)
  const [mapFailed, setMapFailed] = useState(false)
  const initialPositionDoneRef = useRef(false)
  // Highest number of legs rendered so far. `upsert` only ever
  // adds/updates sources; when the consumer shrinks `legs.length` (e.g.
  // "remove last shot") the dropped legs' `leg-dots-{i}` / `leg-cone-{i}`
  // sources+layers would otherwise linger with stale geometry. We track the
  // max so the render effect can tear those orphans down. (Per-leg aim
  // markers don't need this — every render clears and rebuilds all markers.)
  const renderedLegCountRef = useRef(0)
  // The tag is a plain div over the map, moved by hand on every camera move
  // and aim drag so placeAimTag can flip and clamp it at the map's edges.
  const tagRef = useRef<HTMLDivElement>(null)
  const tagAtRef = useRef<GeoPoint | null>(null)
  const placeTagRef = useRef(() => {
    const map = mapRef.current
    const el = tagRef.current
    const at = tagAtRef.current
    if (!el) return
    const c = map?.getContainer()
    const p = map && at ? map.project([at.lng, at.lat]) : null
    const onMap = c && p && p.x >= 0 && p.y >= 0 && p.x <= c.clientWidth && p.y <= c.clientHeight
    el.style.display = onMap ? '' : 'none'
    if (!onMap) return
    const { x, y } = placeAimTag({
      anchor: [p.x, p.y],
      box: { w: el.offsetWidth, h: el.offsetHeight },
      size: { w: c.clientWidth, h: c.clientHeight },
    })
    el.style.transform = `translate(${x}px, ${y}px)`
  })
  // The tag's text changes size with the numbers: re-place after each render.
  useLayoutEffect(() => placeTagRef.current())

  // Init the map once, at a neutral world view — matches RoundMap's pattern
  // (apps/web/src/components/round/RoundMap.tsx): style loads async, camera
  // positioning waits for the `load` event below rather than passing initial
  // center/zoom straight into the constructor.
  useEffect(() => {
    if (!containerRef.current || !MAPBOX_TOKEN_PRESENT) return
    if (mapRef.current) return
    const map = createMap(
      {
        container: containerRef.current,
        style: 'mapbox://styles/mapbox/satellite-streets-v12',
        center: [0, 0],
        zoom: 1,
        attributionControl: false,
      },
      () => setMapFailed(true),
    )
    if (!map) return
    map.addControl(
      new mapboxgl.AttributionControl({ compact: true }),
      'bottom-right',
    )
    map.addControl(
      new mapboxgl.NavigationControl({ showCompass: false }),
      'bottom-right',
    )
    map.on('load', () => setMapLoaded(true))
    map.on('move', placeTagRef.current)
    map.on('resize', placeTagRef.current)
    mapRef.current = map
    return () => {
      for (const m of markersRef.current) m.remove()
      markersRef.current = []
      map.remove()
      mapRef.current = null
      setMapLoaded(false)
    }
    // Init runs exactly once per mount — container/token don't change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Camera: frame the hole "up-the-hole" — rotate so the tee→pin line runs
  // bottom→top (like the mobile live-round map) and fitBounds so tee + pin are
  // both in view with padding. Re-fits when the hole changes (snap on the first
  // paint, animate on later prev/next-hole navigation).
  useEffect(() => {
    if (!mapLoaded) return
    const map = mapRef.current
    if (!map) return
    fitHoleUpward(map, tee, pin, { animate: initialPositionDoneRef.current })
    initialPositionDoneRef.current = true
  }, [mapLoaded, tee.lat, tee.lng, pin.lat, pin.lng])

  // Per-leg overlays (dots, cone, aim marker) + the tee→…→pin route line +
  // the static tee/pin markers. Keyed on [legs, focusedLeg] per the brief;
  // tee/pin are included too since the route + static markers read them
  // directly (they're stable for a given hole, so this rarely re-fires).
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    function render() {
      if (!map) return

      for (const m of markersRef.current) m.remove()
      markersRef.current = []

      // Tear down orphaned per-leg sources+layers for legs that no longer
      // exist (leg count shrank). In `upsert`, layer id === source id, so
      // removing the layer then the source by that id clears both. Existence
      // guards keep removeLayer/removeSource from throwing when absent.
      for (let i = legs.length; i < renderedLegCountRef.current; i++) {
        for (const id of [`leg-dots-${i}`, `leg-cone-${i}`]) {
          if (map.getLayer(id)) map.removeLayer(id)
          if (map.getSource(id)) map.removeSource(id)
        }
      }
      renderedLegCountRef.current = legs.length
      tagAtRef.current = legs[focusedLeg]?.aim ?? null
      placeTagRef.current()

      markersRef.current.push(
        new mapboxgl.Marker({ element: makeTeeDotEl() })
          .setLngLat([tee.lng, tee.lat])
          .addTo(map),
      )
      markersRef.current.push(
        new mapboxgl.Marker({ element: makePinFlagEl(), anchor: 'bottom' })
          .setLngLat([pin.lng, pin.lat])
          .addTo(map),
      )

      legs.forEach((leg, index) => {
        const focused = index === focusedLeg

        const scatter = scatterGeoJSON(
          leg.origin,
          leg.aim,
          leg.club?.dispersion.points ?? [],
        )
        const dotsData: GeoJSON.FeatureCollection = {
          type: 'FeatureCollection',
          features: scatter.features.map((f) => ({
            ...f,
            properties: {
              opacity: focused ? DOTS_OPACITY.focused : DOTS_OPACITY.dimmed,
            },
          })),
        }
        upsert(map, `leg-dots-${index}`, dotsData, {
          type: 'circle',
          paint: {
            'circle-radius': 3,
            'circle-color': OVERLAY_COLOR,
            'circle-opacity': ['get', 'opacity'],
            'circle-stroke-width': 0.5,
            'circle-stroke-color': '#1C211C',
          },
        })

        const cone = leg.club
          ? coneRingGeoJSON(
              leg.origin,
              leg.aim,
              leg.club.dispersion.along95,
              leg.club.dispersion.perp95,
              {
                alongMeanYards: leg.club.dispersion.alongMean,
                perpMeanYards: leg.club.dispersion.perpMean,
              },
            )
          : null
        // When there's no club (no cone), clear the source with an empty
        // FeatureCollection — a Polygon with an empty `coordinates` ring is
        // invalid GeoJSON. An empty collection is valid and renders nothing.
        const coneData: GeoJSON.Feature | GeoJSON.FeatureCollection = cone
          ? {
              ...cone,
              properties: {
                opacity: focused ? CONE_OPACITY.focused : CONE_OPACITY.dimmed,
              },
            }
          : { type: 'FeatureCollection', features: [] }
        upsert(map, `leg-cone-${index}`, coneData, {
          type: 'fill',
          paint: {
            'fill-color': OVERLAY_COLOR,
            'fill-opacity': ['get', 'opacity'],
          },
        })

        const aimMarker = new mapboxgl.Marker({
          element: makeAimMarkerEl(focused),
          draggable: true,
        })
          .setLngLat([leg.aim.lng, leg.aim.lat])
          .addTo(map)
        aimMarker.on('drag', () => {
          const ll = aimMarker.getLngLat()
          if (focused) {
            tagAtRef.current = { lat: ll.lat, lng: ll.lng }
            placeTagRef.current()
          }
          onAimDrag(index, { lat: ll.lat, lng: ll.lng })
        })
        aimMarker.on('dragend', () => {
          const ll = aimMarker.getLngLat()
          onAimChange(index, { lat: ll.lat, lng: ll.lng })
        })
        markersRef.current.push(aimMarker)
      })

      const routeCoords: [number, number][] = [
        [tee.lng, tee.lat],
        ...legs.map((l) => [l.aim.lng, l.aim.lat] as [number, number]),
        [pin.lng, pin.lat],
      ]
      upsert(
        map,
        'route',
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: routeCoords },
        },
        {
          type: 'line',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': ROUTE_COLOR,
            'line-width': 2,
            'line-opacity': 0.75,
          },
        },
      )
    }

    if (!map.isStyleLoaded()) {
      map.once('styledata', render)
      return
    }
    render()
  }, [legs, focusedLeg, tee, pin, onAimChange, onAimDrag])

  return (
    <div style={{ position: 'relative', height: '100%', width: '100%' }}>
      <div
        ref={containerRef}
        style={{
          position: 'absolute',
          inset: 0,
          background: '#1C211C',
        }}
      />
      {tag && (
        <div
          ref={tagRef}
          className="text-caddie-ink"
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            zIndex: 2,
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
            background: '#FBF8F1',
            border: '1px solid #1C211C',
            borderRadius: 3,
            boxShadow: '2px 2px 0 rgba(28,33,28,.55)',
            padding: '5px 8px',
          }}
        >
          {tag}
        </div>
      )}
      {(!MAPBOX_TOKEN_PRESENT || mapFailed) && (
        // One message for a missing token and a runtime failure (owner,
        // 2026-11-02). lib/mapbox logs both.
        <div
          className="absolute inset-0 flex flex-col items-center justify-center text-caddie-ink-dim"
          style={{ background: '#FBF8F1', fontSize: 14, padding: 22, gap: 14, textAlign: 'center' }}
        >
          The map didn&rsquo;t load. Check your connection and try again.
          <button type="button" className="key" onClick={() => window.location.reload()}>
            Try again
          </button>
        </div>
      )}
    </div>
  )
}

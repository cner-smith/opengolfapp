import { useEffect, useState } from 'react'
import { View } from 'react-native'
import Mapbox from '@rnmapbox/maps'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import type { LatLng } from '../HoleMap.types'
import { P } from '../../paper/tokens'

const toCoord = (p: LatLng): [number, number] => [p.lng, p.lat]

const LAND_MS = 160
const RING_MS = 320
const LEG_MS = 280
const RING_R = 26
/** The whole stamp's life; the caller unmounts it after this. */
export const STAMP_MS = 400
const DISC = 18

// LIV-07 "ink stamp" on each Mark, drawn over the map and gone in ~1/3 s:
// the ball lands (a disc over the marker settles 1.18 → 1 and fades onto it),
// one ink ring spreads 0 → 26 dp and fades, and the leg from the previous spot
// draws in. A MarkerView, not the ball's PointAnnotation: Android rasterises
// a PointAnnotation's view, so it can't animate. Touches pass through; reduce
// motion draws nothing.
export function MarkStamp({ at, from, styleLoaded }: { at: LatLng; from: LatLng | null; styleLoaded: boolean }) {
  const reduce = useReducedMotion()
  const t = useSharedValue(0)
  // ms since the Mark, for the leg: drawn by LEG_MS, then it fades into the
  // dotted breadcrumb under it by STAMP_MS.
  const [e, setE] = useState(0)
  useEffect(() => {
    if (reduce) return
    t.value = withTiming(1, { duration: RING_MS, easing: Easing.out(Easing.cubic) })
    let raf = 0
    let t0 = 0
    const step = (now: number) => {
      if (!t0) t0 = now
      const ms = Math.min(STAMP_MS, now - t0)
      setE(ms)
      if (ms < STAMP_MS) raf = requestAnimationFrame(step)
    }
    if (from) raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [reduce, t, from])
  const ring = useAnimatedStyle(() => ({
    opacity: 0.45 * (1 - t.value),
    transform: [{ scale: Math.max(0.01, t.value) }],
  }))
  // The land runs on the same clock, finished at LAND_MS.
  const land = useAnimatedStyle(() => {
    const k = Math.min(1, (t.value * RING_MS) / LAND_MS)
    return { opacity: 1 - k, transform: [{ scale: 1.18 - 0.18 * k }] }
  })
  if (reduce) return null
  const leg = 1 - (1 - Math.min(1, e / LEG_MS)) ** 3
  const legOpacity = e < LEG_MS ? 0.9 : 0.9 * (1 - (e - LEG_MS) / (STAMP_MS - LEG_MS))
  const tip = from ? { lat: from.lat + (at.lat - from.lat) * leg, lng: from.lng + (at.lng - from.lng) * leg } : null
  return (
    <>
      {from && tip && styleLoaded && e < STAMP_MS ? (
        <Mapbox.ShapeSource
          id="markStampLeg"
          shape={{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [toCoord(from), toCoord(tip)] } }}
        >
          <Mapbox.LineLayer id="markStampLegLine" style={{ lineColor: P.raised, lineWidth: 2, lineOpacity: legOpacity, lineCap: 'round' }} />
        </Mapbox.ShapeSource>
      ) : null}
      <Mapbox.MarkerView coordinate={toCoord(at)} anchor={{ x: 0.5, y: 0.5 }} allowOverlap pointerEvents="none">
        <View pointerEvents="none" style={{ width: RING_R * 2 + 4, height: RING_R * 2 + 4, alignItems: 'center', justifyContent: 'center' }}>
          <Animated.View
            style={[
              { position: 'absolute', width: RING_R * 2, height: RING_R * 2, borderRadius: RING_R, borderWidth: 1.5, borderColor: P.ink },
              ring,
            ]}
          />
          <Animated.View
            style={[
              { width: DISC, height: DISC, borderRadius: DISC / 2, backgroundColor: P.forest, borderWidth: 2, borderColor: P.raised },
              land,
            ]}
          />
        </View>
      </Mapbox.MarkerView>
    </>
  )
}

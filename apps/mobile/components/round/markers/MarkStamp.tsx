import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import Mapbox from '@rnmapbox/maps'
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import type { LatLng } from '../HoleMap.types'
import { P } from '../../paper/tokens'

const toCoord = (p: LatLng): [number, number] => [p.lng, p.lat]

// Lets the new coordinate reach the map (the MarkerView's native update and
// the camera's first frame) before the stamp starts, so its first frames show
// at the new spot. The disc waits too: shown at once, it painted a frame at the
// previous ball before the view annotation moved.
const START_MS = 80
const LAND_MS = 220
const LAND_FADE_MS = 160
const RING_MS = 520
const LEG_MS = 320
const LEG_LIFE_MS = 900
const RING_R = 26
const DISC = 18

// LIV-07 "ink stamp" on each Mark: the ball lands (a disc over the marker
// settles 1.18 → 1, then fades onto it), one ink ring spreads 0 → 26 dp and
// fades, and the leg from the previous spot draws in, then fades into the
// dotted breadcrumb under it.
//
// Mounted for the whole live hole and played on each new `play`, never mounted at the
// Mark: an rnmapbox MarkerView only joins the map once Android has laid its
// view out (RNMBXMarkerView.add() returns while width/height are 0 and waits
// for onLayoutChange), and a ShapeSource/LineLayer is added to the style
// asynchronously, so a stamp mounted at the Mark spent most of its life
// invisible. A MarkerView, not the ball's PointAnnotation: Android rasterises
// a PointAnnotation's view, so it can't animate. A Mark is made where the
// player stands, so the stamp sits on the GPS puck: Mapbox hides a view
// annotation that collides with the puck unless allowOverlapWithPuck is set
// (default false; RNMBXMarkerView passes it to ViewAnnotationOptions), which
// hid the whole stamp at the new spot. Touches pass through; reduce motion
// draws nothing.
export function MarkStamp({ at, from, play, styleLoaded }: { at: LatLng; from: LatLng | null; play: number; styleLoaded: boolean }) {
  const reduce = useReducedMotion()
  const ring = useSharedValue(1)
  const land = useSharedValue(1)
  const landOpacity = useSharedValue(0)
  // ms since the leg started; LEG_LIFE_MS = idle (hidden).
  const [e, setE] = useState(LEG_LIFE_MS)
  // Plays when `play` moves past the last one seen: never on mount or when a
  // hole change hands back an older Mark.
  const played = useRef(play)
  useEffect(() => {
    if (play <= played.current) return
    played.current = play
    if (reduce) return
    ring.value = 0
    ring.value = withDelay(START_MS, withTiming(1, { duration: RING_MS, easing: Easing.out(Easing.cubic) }))
    land.value = 0
    land.value = withDelay(START_MS, withTiming(1, { duration: LAND_MS, easing: Easing.out(Easing.cubic) }))
    landOpacity.value = 0
    landOpacity.value = withSequence(
      withDelay(START_MS, withTiming(1, { duration: 0 })),
      withDelay(LAND_MS, withTiming(0, { duration: LAND_FADE_MS })),
    )
    if (!from) return
    let raf = 0
    let t0 = 0
    const step = (now: number) => {
      if (!t0) t0 = now
      const ms = Math.min(LEG_LIFE_MS, Math.max(0, now - t0 - START_MS))
      setE(ms)
      if (ms < LEG_LIFE_MS) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
    // Replays on `play` only; `from` is read as it is at the Mark.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [play, reduce])
  const ringStyle = useAnimatedStyle(() => ({
    opacity: ring.value >= 1 ? 0 : 0.45 * (1 - ring.value),
    transform: [{ scale: Math.max(0.01, ring.value) }],
  }))
  const landStyle = useAnimatedStyle(() => ({
    opacity: landOpacity.value,
    transform: [{ scale: 1.18 - 0.18 * land.value }],
  }))
  if (reduce) return null
  const leg = 1 - (1 - Math.min(1, e / LEG_MS)) ** 3
  const legOpacity = e >= LEG_LIFE_MS ? 0 : e < LEG_MS ? 0.9 : 0.9 * (1 - (e - LEG_MS) / (LEG_LIFE_MS - LEG_MS))
  const start = from ?? at
  const tip = { lat: start.lat + (at.lat - start.lat) * leg, lng: start.lng + (at.lng - start.lng) * leg }
  return (
    <>
      {styleLoaded ? (
        <Mapbox.ShapeSource
          id="markStampLeg"
          shape={{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [toCoord(start), toCoord(tip)] } }}
        >
          <Mapbox.LineLayer id="markStampLegLine" style={{ lineColor: P.raised, lineWidth: 2, lineOpacity: legOpacity, lineCap: 'round' }} />
        </Mapbox.ShapeSource>
      ) : null}
      <Mapbox.MarkerView coordinate={toCoord(at)} anchor={{ x: 0.5, y: 0.5 }} allowOverlap allowOverlapWithPuck pointerEvents="none">
        <View pointerEvents="none" style={{ width: RING_R * 2 + 4, height: RING_R * 2 + 4, alignItems: 'center', justifyContent: 'center' }}>
          <Animated.View
            style={[
              { position: 'absolute', width: RING_R * 2, height: RING_R * 2, borderRadius: RING_R, borderWidth: 1.5, borderColor: P.ink },
              ringStyle,
            ]}
          />
          <Animated.View
            style={[
              { width: DISC, height: DISC, borderRadius: DISC / 2, backgroundColor: P.forest, borderWidth: 2, borderColor: P.raised },
              landStyle,
            ]}
          />
        </View>
      </Mapbox.MarkerView>
    </>
  )
}

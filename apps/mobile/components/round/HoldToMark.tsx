// Hold on the map to mark the ball: after a still hold the aim drag's
// magnifier shows what the thumb covers, a ball follows the finger, and
// letting go places the ball there (the same path as a tap). Its own file for
// HoleMap's 1,000-line cap.
//
// A gesture-handler Pan with activateAfterLongPress, not MapView onLongPress:
// rnmapbox's onLongPress fires once with no moves after it, and RNGH's
// LongPress cancels once the finger travels past maxDist even while active.
// The Pan fails if the finger moves past the touch slop before the hold
// completes, so a pan or pinch still reaches the map; once active, RNGH's root
// view stops passing the touch to the map, so the map stays put under the hold.
import { forwardRef, useImperativeHandle, useMemo, useRef, useState, type RefObject } from 'react'
import { View } from 'react-native'
import type Mapbox from '@rnmapbox/maps'
import { Gesture } from 'react-native-gesture-handler'
import { haptic } from '../../lib/haptics'
import type { LatLng } from './HoleMap.types'
import type { MagnifierHandle } from './Magnifier'
import { Marker } from './markers/Marker'

const HOLD_MS = 400
const BALL = 18

export interface HoldBallHandle {
  move: (x: number, y: number) => void
  hide: () => void
}

/** The ball under the finger while held (screen space, so a move re-renders only it). */
export const HoldBall = forwardRef<HoldBallHandle>(function HoldBall(_, ref) {
  const [at, setAt] = useState<[number, number] | null>(null)
  useImperativeHandle(ref, () => ({ move: (x, y) => setAt([x, y]), hide: () => setAt(null) }))
  if (!at) return null
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: at[0] - BALL / 2, top: at[1] - BALL / 2 }}>
      <Marker color="#1F3D2C" border="#FBF8F1" size={BALL} />
    </View>
  )
})

export function useHoldToMark({ enabled, map, loupe, ball, draggingRef, onPlace }: {
  enabled: boolean
  map: RefObject<Mapbox.MapView | null>
  loupe: RefObject<MagnifierHandle | null>
  ball: RefObject<HoldBallHandle | null>
  /** Held true for the hold, so a GPS fix doesn't move the ball meanwhile. */
  draggingRef?: { current: boolean }
  onPlace: (at: LatLng) => void
}) {
  const place = useRef(onPlace)
  place.current = onPlace
  const holding = useRef(false)
  const shown = useRef(false)
  const busy = useRef(false)
  const next = useRef<[number, number] | null>(null)

  return useMemo(() => {
    const project = async (x: number, y: number): Promise<LatLng | null> => {
      const m = map.current
      if (!m) return null
      try {
        const [lng, lat] = await m.getCoordinateFromView([x, y])
        return Number.isFinite(lat) && Number.isFinite(lng) ? { lat: lat!, lng: lng! } : null
      } catch {
        return null // map released mid-hold
      }
    }
    // One projection in flight; a move that lands meanwhile waits as the latest point.
    const follow = async (x: number, y: number) => {
      ball.current?.move(x, y)
      next.current = [x, y]
      if (busy.current) return
      busy.current = true
      while (next.current && holding.current) {
        const [px, py] = next.current
        next.current = null
        const at = await project(px, py)
        if (!at || !holding.current) continue
        if (shown.current) loupe.current?.move(at, px, py)
        else loupe.current?.show(at, px, py)
        shown.current = true
      }
      busy.current = false
    }
    const stop = () => {
      holding.current = false
      next.current = null
      if (draggingRef) draggingRef.current = false
      loupe.current?.hide()
      ball.current?.hide()
    }
    return Gesture.Pan()
      .enabled(enabled)
      .activateAfterLongPress(HOLD_MS)
      // A second finger is a pinch: fail (or cancel) the hold.
      .maxPointers(1)
      .runOnJS(true)
      .onStart((e) => {
        holding.current = true
        shown.current = false
        if (draggingRef) draggingRef.current = true
        haptic('grab')
        void follow(e.x, e.y)
      })
      .onUpdate((e) => {
        if (holding.current) void follow(e.x, e.y)
      })
      .onEnd((e, success) => {
        stop()
        if (!success) return
        void project(e.x, e.y).then((at) => {
          if (at) place.current(at)
        })
      })
  }, [enabled, map, loupe, ball, draggingRef])
}

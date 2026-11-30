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
import { distanceYards } from '../../lib/maps'
import type { LatLng } from './HoleMap.types'
import type { MagnifierHandle } from './Magnifier'
import { Marker } from './markers/Marker'

const HOLD_MS = 400
const BALL = 18
// A hold that starts this close to the ball (its 44 pt grab disc) is a hold on the ball.
const GRAB_DP = 22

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

export function useHoldToMark({ enabled, map, loupe, ball, draggingRef, keepBall, onPlace }: {
  enabled: boolean
  map: RefObject<Mapbox.MapView | null>
  loupe: RefObject<MagnifierHandle | null>
  ball: RefObject<HoldBallHandle | null>
  /** Held true for the hold, so a GPS fix doesn't move the ball meanwhile. */
  draggingRef?: { current: boolean }
  /** The ball a still hold on it leaves alone (Place ball only). */
  keepBall?: LatLng | null
  onPlace: (at: LatLng) => void
}) {
  const place = useRef(onPlace)
  place.current = onPlace
  const keep = useRef(keepBall ?? null)
  keep.current = keepBall ?? null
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
        const b = keep.current
        const x0 = e.x - e.translationX
        const y0 = e.y - e.translationY
        void Promise.all([project(e.x, e.y), b ? project(x0, y0) : null, b ? project(x0 + GRAB_DP, y0) : null]).then(
          ([at, from, edge]) => {
            if (!at) return
            // A hold that starts on the ball drags it, as the marker's own drag does (#1111): the
            // ball moves by the finger's travel, and a press without a move leaves it alone (still
            // following GPS) rather than pinning it where the finger sat.
            if (b && from && edge && distanceYards(b, from) <= distanceYards(from, edge)) {
              if (distanceYards(from, at) < 0.5) return
              place.current({ lat: b.lat + at.lat - from.lat, lng: b.lng + at.lng - from.lng })
              return
            }
            place.current(at)
          },
        )
      })
  }, [enabled, map, loupe, ball, draggingRef])
}

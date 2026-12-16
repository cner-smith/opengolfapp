import { useEffect, useLayoutEffect, useRef, type MutableRefObject, type ReactNode } from 'react'
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { P } from '../../paper/tokens'

const FADE = { duration: 180, easing: Easing.out(Easing.cubic) }

/** The top picture on screen: its id and opacity, for a switch to read and turn. */
export type TopOpacity = { id: number; o: SharedValue<number> }

/**
 * Runs a top's fade toward `to`, from the opacity it is at; `onEnd(fadeN)`
 * when it gets there. A switch turns a top already fading with this straight
 * from the tap (#1840), before React renders the switch: the switch's commit
 * holds Reanimated's view updates until it is mounted (ReanimatedCommitHook),
 * so a fade still running the old way meanwhile showed a drop toward the other mode.
 */
export function fadeTop(o: SharedValue<number>, to: 0 | 1, fadeN: number, onEnd: (fadeN: number) => void) {
  o.value = withTiming(to, FADE, (done) => {
    'worklet'
    if (done) runOnJS(onEnd)(fadeN)
  })
}

// One picture of the green, keyed by its id (core switchPictures). The top one
// sits on the panel's paper, so nothing of the picture under it (the plates
// past the outline) shows through while it is at full. It fades as one layer
// (needsOffscreenAlphaCompositing): Android otherwise applies the opacity to
// each child, so the paper went see-through and the outline, rulers and flag
// the two pictures share dimmed mid-fade. A picture starts its own fade when
// it becomes the top; later turns come from the switch (fadeTop). A fade out
// waits two frames: the switch can also add map layers, which rnmapbox does
// on the UI thread, and a fade started then stalled, then cut.
export function PictureSlot({
  id,
  fade,
  fadeN,
  topRef,
  live,
  onEnd,
  children,
}: {
  id: number
  fade: 'in' | 'out' | null
  fadeN: number
  topRef: MutableRefObject<TopOpacity | null>
  /** Whether fade `fadeN` is still the top's current one (a switch can turn it before it starts). */
  live: (fadeN: number) => boolean
  onEnd: (fadeN: number) => void
  children: ReactNode
}) {
  const o = useSharedValue(1)
  const isTop = fade !== null
  useLayoutEffect(() => {
    if (!isTop) return
    const mine = { id, o }
    topRef.current = mine
    return () => {
      if (topRef.current === mine) topRef.current = null
    }
  }, [isTop, id, o, topRef])
  useEffect(() => {
    if (!fade) return
    const run = () => live(fadeN) && fadeTop(o, fade === 'in' ? 1 : 0, fadeN, onEnd)
    if (fade === 'in') {
      run()
      return
    }
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(run)
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
    // Starts when the picture becomes the top only; a turn after that is fadeTop's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTop])
  const style = useAnimatedStyle(() => ({ opacity: o.value }))
  return (
    <Animated.View
      pointerEvents="none"
      needsOffscreenAlphaCompositing
      style={[{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }, isTop && { backgroundColor: P.raised }, style]}
    >
      {children}
    </Animated.View>
  )
}

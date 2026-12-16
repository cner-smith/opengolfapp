import { useEffect, useLayoutEffect, useRef, type MutableRefObject, type ReactNode } from 'react'
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { P } from '../../paper/tokens'

const FADE = { duration: 180, easing: Easing.out(Easing.cubic) }

/** The top picture on screen: its id, opacity and the fade it runs, for a switch to read and turn. */
export type TopOpacity = { id: number; o: SharedValue<number>; fadeN: number }

/**
 * Runs a top's fade toward `to`, from the opacity it is at; `onEnd(fadeN)`
 * when it gets there. A switch turns a top already fading with this straight
 * from the tap (#1840), before React renders the switch: the switch's commit
 * holds Reanimated's view updates until it is mounted (ReanimatedCommitHook),
 * so a fade still running the old way meanwhile showed a drop toward the other mode.
 */
export function fadeTop(top: TopOpacity, to: 0 | 1, fadeN: number, onEnd: (fadeN: number) => void) {
  top.fadeN = fadeN
  top.o.value = withTiming(to, FADE, (done) => {
    'worklet'
    if (done) runOnJS(onEnd)(fadeN)
  })
}

// One picture of the green, keyed by its id (core switchPictures). The top one
// sits on the panel's paper, so nothing of the picture under it (the plates
// past the outline) shows through while it is at full. It fades as one layer
// (needsOffscreenAlphaCompositing): Android otherwise applies the opacity to
// each child, so the paper went see-through and the outline, rulers and flag
// the two pictures share dimmed mid-fade. The top starts its own fade for each
// fadeN it is not already running: when it becomes the top, or when a fade end
// and a switch land in one render, so it stays the top with a new fade (a
// turn at the tap already runs its fadeN, fadeTop). A fade out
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
  const mine = useRef<TopOpacity>({ id, o, fadeN: -1 }).current
  const isTop = fade !== null
  useLayoutEffect(() => {
    if (!isTop) return
    topRef.current = mine
    return () => {
      if (topRef.current === mine) topRef.current = null
    }
  }, [isTop, mine, topRef])
  useEffect(() => {
    if (!fade || mine.fadeN === fadeN) return
    const run = () => live(fadeN) && mine.fadeN !== fadeN && fadeTop(mine, fade === 'in' ? 1 : 0, fadeN, onEnd)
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
    // A turn of the fade it runs is fadeTop's, at the tap.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTop, fadeN])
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

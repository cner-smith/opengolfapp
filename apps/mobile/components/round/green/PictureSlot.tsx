import { useCallback, useEffect, useLayoutEffect, useRef, type MutableRefObject, type ReactNode } from 'react'
import Animated, { Easing, runOnJS, runOnUI, useAnimatedStyle, useFrameCallback, useSharedValue, type FrameInfo, type SharedValue } from 'react-native-reanimated'
import { P } from '../../paper/tokens'

const FADE_MS = 180
// In and out: the first frames of a fade move little, so frames Reanimated
// holds back while a React commit is mounted (ReanimatedCommitHook pauses its
// commits; the fade's clock runs on) cost little when they come at the start,
// where a switch's commits land. An ease out lost ~0.6 of the picture to three
// held frames, a cut (#1862).
const EASE = Easing.inOut(Easing.cubic)
/**
 * The most a fade moves on in one frame, ms (a 60 Hz frame and a bit). A
 * time-based fade (withTiming) jumps ahead after a long frame: drawing a new
 * picture (react-native-svg rasterises on the UI thread) or a commit can hold
 * the UI thread 100-400 ms, and the next frame showed the fade near its end,
 * a cut (#1851, #1862). Capped, a long frame only pauses the fade.
 */
const STEP_MS = 20
/** `t` of a slot with no fade running; `START` = a fade set, starting from where `o` is. */
const IDLE = -2
const START = -1

/** The top picture on screen: its id, opacity and the fade it runs, for a switch to read and turn. */
export type TopOpacity = {
  id: number
  o: SharedValue<number>
  fadeN: number
  /** Starts (or turns) the fade toward `to`, from the opacity it is at. */
  run: (to: 0 | 1, fadeN: number, onEnd: (fadeN: number) => void) => void
  /** Stops the fade where it is (core PictureTurn `hold`). */
  hold: () => void
}

/**
 * Runs a top's fade toward `to`, from the opacity it is at; `onEnd(fadeN)`
 * when it gets there. A switch turns a top already fading with this straight
 * from the tap (#1840), before React renders the switch.
 */
export function fadeTop(top: TopOpacity, to: 0 | 1, fadeN: number, onEnd: (fadeN: number) => void) {
  top.fadeN = fadeN
  top.run(to, fadeN, onEnd)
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
  // The fade: where it goes, from where, how far in (ms of fade shown), and its fadeN.
  const to = useSharedValue(0)
  const from = useSharedValue(1)
  const t = useSharedValue(IDLE)
  const n = useSharedValue(-1)
  const ended = useRef<(fadeN: number) => void>(() => {})
  // The fadeN last started: an end that lands after the next start must not stop its frames.
  const latest = useRef(-1)
  // Stable, so the frame callback is registered once (useFrameCallback re-registers on a new callback).
  const finish = useRef((fadeN: number) => {
    if (fadeN === latest.current) frames.setActive(false)
    ended.current(fadeN)
  }).current
  const step = useCallback((f: FrameInfo) => {
    'worklet'
    if (t.value === IDLE) return
    if (t.value === START) {
      from.value = o.value
      t.value = 0
    }
    t.value = Math.min(FADE_MS, t.value + Math.min(f.timeSincePreviousFrame ?? 16, STEP_MS))
    o.value = from.value + (to.value - from.value) * EASE(t.value / FADE_MS)
    if (t.value < FADE_MS) return
    t.value = IDLE
    runOnJS(finish)(n.value)
    // Shared values and `finish` are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const frames = useFrameCallback(step, false)
  const mine = useRef<TopOpacity>({
    id,
    o,
    fadeN: -1,
    run: (goTo, fadeN, onEnd) => {
      ended.current = onEnd
      latest.current = fadeN
      runOnUI((v: number, k: number) => {
        'worklet'
        to.value = v
        n.value = k
        t.value = START
      })(goTo, fadeN)
      frames.setActive(true)
    },
    hold: () => {
      latest.current = -1
      runOnUI(() => {
        'worklet'
        t.value = IDLE
      })()
      frames.setActive(false)
    },
  }).current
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

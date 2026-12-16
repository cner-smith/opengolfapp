import { useEffect, useLayoutEffect, type MutableRefObject, type ReactNode } from 'react'
import Animated, { Easing, runOnJS, runOnUI, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { P } from '../../paper/tokens'
import type { GreenMode } from './GreenDrawing'

const FADE = { duration: 180, easing: Easing.out(Easing.cubic) }

// The green's pictures during a mode switch (#1829): `bottom` is the mode
// picked, drawn at full; `top`, when set, is the picture it replaces, fading
// out over it (or back in, `topIn`, when its mode is picked again). The
// bottom only ever changes under a top that is still showing, so the paper
// is never bare, and a top only becomes the bottom once it is back at full.
// `topFaint`: the top is under half shown, so the bottom is the picture on screen.
export type Pictures = { bottom: GreenMode; top: GreenMode | null; topIn: boolean; n: number }

export function nextPictures(c: Pictures, to: GreenMode, topFaint: boolean): Pictures {
  const n = c.n + 1
  // The top is picked again: it fades back in, from wherever it is, over the
  // bottom, which stays until the top is at full.
  if (c.top && to === c.top) return { ...c, topIn: true, n }
  // The top keeps fading out: over the bottom picked again, or, while it is
  // what shows most, over the new mode, which replaces the bottom under it.
  if (c.top && (to === c.bottom || !topFaint)) return { bottom: to, top: c.top, topIn: false, n }
  // The bottom is what shows (most): it becomes the top, at full, over the new
  // one; a faint top is dropped.
  return { bottom: to, top: c.bottom, topIn: false, n }
}

export function endPictures(c: Pictures, n: number): Pictures {
  if (c.n !== n || !c.top) return c
  return c.topIn ? { bottom: c.top, top: null, topIn: false, n } : { ...c, top: null }
}

/**
 * A switch while a top is on screen (#1840), on the UI thread: the top's fade
 * turns toward the picked mode from the opacity it is drawn at (1 = picked
 * again, 0 = its bottom picked again while it was coming back, null = leave
 * it), then `report` gets whether it was under half shown. Nothing is read on
 * JS: the switch's React commit pauses Reanimated's view updates until it is
 * mounted (ReanimatedCommitHook), and a fade still running the old way meanwhile
 * showed its end for a frame after the pause, then came back from about 0.
 * A top that already reached 0 is left to end.
 */
export function turnTop(top: SharedValue<number>, toward: 0 | 1 | null, report: (topFaint: boolean) => void) {
  runOnUI(() => {
    'worklet'
    const at = top.value
    if (toward !== null && at > 0) top.value = withTiming(toward, FADE)
    runOnJS(report)(at < 0.5)
  })()
}

// One picture of the green, keyed by its mode. The top one sits on the panel's
// paper, so nothing of the picture under it (the plates past the outline)
// shows through while it is at full. It fades as one layer
// (needsOffscreenAlphaCompositing): Android otherwise applies the opacity to
// each child, so the paper went see-through and the outline, rulers and flag
// the two pictures share dimmed mid-fade. A fade out waits two frames: the
// switch can also add map layers, which rnmapbox does on the UI thread, and
// a fade started then stalled, then cut.
export function PictureSlot({
  fade,
  turn,
  opacityRef,
  onDone,
  children,
}: {
  fade: 'in' | 'out' | null
  turn: number
  opacityRef?: MutableRefObject<SharedValue<number> | null>
  onDone?: (turn: number) => void
  children: ReactNode
}) {
  const o = useSharedValue(1)
  useLayoutEffect(() => {
    if (!opacityRef) return
    opacityRef.current = o
    return () => {
      if (opacityRef.current === o) opacityRef.current = null
    }
  }, [opacityRef, o])
  useEffect(() => {
    if (!fade) return
    const run = () => {
      // From the value as drawn: a fade turned by turnTop carries on smoothly.
      o.value = withTiming(fade === 'in' ? 1 : 0, FADE, (done) => {
        if (done && onDone) runOnJS(onDone)(turn)
      })
    }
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
    // A fade starts on the turn alone; onDone checks the turn through the updater.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fade, turn])
  const style = useAnimatedStyle(() => ({ opacity: o.value }))
  return (
    <Animated.View
      pointerEvents="none"
      needsOffscreenAlphaCompositing
      style={[{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }, fade && { backgroundColor: P.raised }, style]}
    >
      {children}
    </Animated.View>
  )
}

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { View } from 'react-native'
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'

// Turns the content over when `swapKey` changes, and only then: between
// changes the content just updates in place (GPS jitter never moves it).
// The old content leaves by (-dx, -dy) and fades in `outMs`; the new arrives
// from (dx, dy) in `inMs`. The incoming side is the live children, so a value
// that lands a render after the key still rolls in. Reduce motion: a 120 ms
// crossfade. Never blocks touches: the leaving copy is pointerEvents none.
//
// The turn is laid out in the render that sees the new key, so the leaving
// copy, the hidden new content and the held height all reach the screen in
// one commit. Set from an effect, the copy mounted a frame after the new
// content (whose opacity is a shared value, written straight to the UI
// thread) had already gone to 0: a frame with neither. The box keeps its
// height until the old copy is gone: the new content can be shorter for a
// render or two (a hole change shows "—" until the pin loads), and the
// leaving copy is absolute, so the row shrank and clipped it (LIV-08).
export function RollSwap({
  swapKey,
  dx = 0,
  dy = 0,
  outMs,
  inMs,
  fadeIn = true,
  children,
}: {
  swapKey: string | number
  dx?: number
  dy?: number
  outMs: number
  inMs: number
  /** false: the new content is simply there under the leaving copy (a
   *  picture whose frame both share, so the frame never dims). Reduce
   *  motion: swapped at once. */
  fadeIn?: boolean
  children: ReactNode
}) {
  const reduce = useReducedMotion()
  // The content and box height as last committed / laid out.
  const lastNode = useRef<ReactNode>(children)
  const lastH = useRef(0)
  const [turn, setTurn] = useState<{
    key: string | number
    n: number
    leaving: { node: ReactNode; h: number } | null
    held: boolean
  }>({ key: swapKey, n: 0, leaving: null, held: false })
  if (turn.key !== swapKey) {
    // Reduce motion swaps a picture at once: there is nothing to move, only a fade.
    const leaving = reduce && !fadeIn ? null : { node: lastNode.current, h: lastH.current }
    setTurn({ key: swapKey, n: turn.n + 1, leaving, held: true })
  }
  const pIn = useSharedValue(1)
  useLayoutEffect(() => {
    if (turn.n > 0) pIn.value = 0
  }, [turn.n, pIn])
  useEffect(() => {
    if (turn.n === 0) return
    // Held at the start pose for two frames, then run. The key usually changes
    // with a hole change or a Mark, whose commit also adds and removes map
    // layers and MarkerViews; on Android rnmapbox does that style work on the
    // main thread, the thread Reanimated animates on, so a turn started in
    // the same frame stalled at its start and then snapped to its end. A JS
    // frame callback only fires once the main thread has drawn a frame.
    const n = turn.n
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        pIn.value = withTiming(1, { duration: reduce ? 120 : inMs, easing: Easing.out(Easing.cubic) })
        setTurn((c) => (c.n === n ? { ...c, held: false } : c))
      })
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
    // A turn happens on the key alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn.n])
  useEffect(() => {
    lastNode.current = children
  })
  const move = reduce ? 0 : 1
  const inStyle = useAnimatedStyle(() => ({
    opacity: fadeIn ? pIn.value : 1,
    transform: [{ translateX: (1 - pIn.value) * dx * move }, { translateY: (1 - pIn.value) * dy * move }],
  }))
  const leaving = turn.leaving
  // Later siblings draw on top. A fading-in new content goes over the old; a
  // new picture that is simply there goes under it, or it hid the old copy at
  // once and the turn showed as a one-frame cut (#1829).
  const outgoing = leaving ? (
        <Leaving
          key={turn.n}
          go={!turn.held}
          dx={dx * move}
          dy={dy * move}
          ms={reduce ? 120 : outMs}
          onDone={() => setTurn((c) => (c.n === turn.n ? { ...c, leaving: null } : c))}
        >
          {leaving.node}
        </Leaving>
      ) : null
  return (
    <View
      onLayout={(e) => {
        lastH.current = e.nativeEvent.layout.height
      }}
      style={leaving ? { minHeight: leaving.h, justifyContent: 'flex-end' } : undefined}
    >
      {fadeIn ? outgoing : null}
      {/* Hidden by a plain style while held: it commits with the copy above. */}
      <View style={fadeIn && turn.held ? { opacity: 0 } : undefined}>
        <Animated.View style={inStyle}>{children}</Animated.View>
      </View>
      {fadeIn ? null : outgoing}
    </View>
  )
}

// Glides its height to its content's whenever the content's height changes
// (a longer sentence, a chart that grows once its numbers land), so what sits
// below moves over 260 ms instead of jumping. The first height is taken as
// is. Reduce motion: the new height at once.
export function GlideHeight({ children }: { children: ReactNode }) {
  const reduce = useReducedMotion()
  const h = useSharedValue(-1)
  // Unmeasured: no height, the content's own. RN's flexShrink 0 lets the
  // inner view keep its natural height inside a fixed one, so onLayout
  // always reports the content's height.
  const style = useAnimatedStyle(() => (h.value < 0 ? {} : { height: h.value }))
  return (
    <Animated.View style={[{ overflow: 'hidden' }, style]}>
      <View
        onLayout={(e) => {
          const next = e.nativeEvent.layout.height
          h.value = h.value < 0 || reduce ? next : withTiming(next, { duration: 260, easing: Easing.out(Easing.cubic) })
        }}
      >
        {children}
      </View>
    </Animated.View>
  )
}

// The old content on its way out. Its progress starts at 0 when it mounts, so
// it is fully shown from its first frame.
function Leaving({
  go,
  dx,
  dy,
  ms,
  onDone,
  children,
}: {
  go: boolean
  dx: number
  dy: number
  ms: number
  onDone: () => void
  children: ReactNode
}) {
  const p = useSharedValue(0)
  useEffect(() => {
    if (!go) return
    p.value = withTiming(1, { duration: ms, easing: Easing.out(Easing.cubic) }, (done) => {
      if (done) runOnJS(onDone)()
    })
    // onDone only checks the turn number through the state updater.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [go])
  const style = useAnimatedStyle(() => ({
    opacity: 1 - p.value,
    transform: [{ translateX: -p.value * dx }, { translateY: -p.value * dy }],
  }))
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, top: 0 }, style]}>
      {children}
    </Animated.View>
  )
}

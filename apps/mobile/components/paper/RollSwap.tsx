import { useEffect, useRef, useState, type ReactNode } from 'react'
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
   *  picture whose frame both share, so the frame never dims). */
  fadeIn?: boolean
  children: ReactNode
}) {
  const reduce = useReducedMotion()
  // The content as last committed: read by the turn below before the
  // effect after it moves it on to this commit's children.
  const lastNode = useRef<ReactNode>(children)
  const lastKey = useRef(swapKey)
  const turns = useRef(0)
  const [leaving, setLeaving] = useState<{ node: ReactNode; n: number } | null>(null)
  const pIn = useSharedValue(1)
  const pOut = useSharedValue(1)
  useEffect(() => {
    if (lastKey.current === swapKey) return
    lastKey.current = swapKey
    turns.current += 1
    setLeaving({ node: lastNode.current, n: turns.current })
    pIn.value = 0
    pOut.value = 0
    // Held at the start pose for two frames, then run. The key usually changes
    // with a hole change or a Mark, whose commit also adds and removes map
    // layers and MarkerViews; on Android rnmapbox does that style work on the
    // main thread, the thread Reanimated animates on, so a turn started in
    // the same frame stalled at its start and then snapped to its end. A JS
    // frame callback only fires once the main thread has drawn a frame.
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        pIn.value = withTiming(1, { duration: reduce ? 120 : inMs, easing: Easing.out(Easing.cubic) })
        pOut.value = withTiming(1, { duration: reduce ? 120 : outMs, easing: Easing.out(Easing.cubic) }, (done) => {
          if (done) runOnJS(setLeaving)(null)
        })
      })
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
    // A turn happens on the key alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [swapKey])
  useEffect(() => {
    lastNode.current = children
  })
  const move = reduce ? 0 : 1
  const inStyle = useAnimatedStyle(() => ({
    opacity: fadeIn ? pIn.value : 1,
    transform: [{ translateX: (1 - pIn.value) * dx * move }, { translateY: (1 - pIn.value) * dy * move }],
  }))
  const outStyle = useAnimatedStyle(() => ({
    opacity: 1 - pOut.value,
    transform: [{ translateX: -pOut.value * dx * move }, { translateY: -pOut.value * dy * move }],
  }))
  return (
    <View>
      {leaving ? (
        <Animated.View key={leaving.n} pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, top: 0 }, outStyle]}>
          {leaving.node}
        </Animated.View>
      ) : null}
      <Animated.View style={inStyle}>{children}</Animated.View>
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

import { useEffect, useState, type ReactNode } from 'react'
import { View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'

// Lines that fold away (height 220 ms, out-quad) instead of jumping, so the
// map below slides up. Reduce Motion: instant. Once measured, the lines sit
// absolutely inside the clip, so the folded (0 dp) box can't squeeze them and
// report a 0 height that would keep them folded on the way back.
export function CollapseLines({ open, children }: { open: boolean; children: ReactNode }) {
  const reduce = useReducedMotion()
  const [h, setH] = useState(0)
  const p = useSharedValue(open ? 1 : 0)
  useEffect(() => {
    if (reduce) {
      p.value = open ? 1 : 0
      return
    }
    // Started two frames on, as RollSwap does: the tab change mounts the
    // Scorecard tab in the same commit, and on Android that mount holds the
    // main thread (where Reanimated animates) past 220 ms, so an unfold
    // started at once came out as a one-frame cut. A JS frame callback only
    // fires once the main thread has drawn a frame.
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        p.value = withTiming(open ? 1 : 0, { duration: 220, easing: Easing.out(Easing.quad) })
      })
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [open, reduce, p])
  const style = useAnimatedStyle(() => (h > 0 ? { height: h * p.value, opacity: p.value } : { opacity: p.value }))
  return (
    <Animated.View style={[{ overflow: 'hidden' }, style]} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'} accessibilityElementsHidden={!open}>
      <View
        style={h > 0 ? { position: 'absolute', top: 0, left: 0, right: 0 } : undefined}
        onLayout={(e) => {
          const next = e.nativeEvent.layout.height
          if (next > 0) setH(next)
        }}
      >
        {children}
      </View>
    </Animated.View>
  )
}


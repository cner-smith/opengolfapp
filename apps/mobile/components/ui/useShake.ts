import {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated'

// The "no" shake (ONB-04): translateX 0, -8, 8, -5, 5, -2, 0 over 320 ms.
// Put `style` on an Animated.View round the thing that was wrong and call
// `shake()`. Reduce motion: no shake (the caller's colour and haptic still say it).
const STEPS = [-8, 8, -5, 5, -2, 0]
const STEP_MS = 320 / STEPS.length

export function useShake() {
  const reduceMotion = useReducedMotion()
  const x = useSharedValue(0)
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }))
  const shake = () => {
    if (reduceMotion) return
    x.value = withSequence(
      ...STEPS.map((to) => withTiming(to, { duration: STEP_MS, easing: Easing.inOut(Easing.quad) })),
    )
  }
  return { style, shake }
}

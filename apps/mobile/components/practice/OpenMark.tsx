import { useEffect, type ReactNode } from 'react'
import { Text } from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { TYPE } from '../../lib/typography'
import { FONT_CAP, P } from '../paper/tokens'

// The serif '▸' on a row that opens in place: it turns down (90°, 180 ms,
// ease-out) while the row is open. Under Reduce Motion it snaps.
export function OpenMark({ open, color = P.inkDim }: { open: boolean; color?: string }) {
  const reduce = useReducedMotion()
  const turn = useSharedValue(open ? 90 : 0)
  useEffect(() => {
    turn.value = reduce ? (open ? 90 : 0) : withTiming(open ? 90 : 0, { duration: 180, easing: Easing.out(Easing.cubic) })
  }, [open, reduce, turn])
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value}deg` }] }))
  return (
    <Animated.View style={style} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serifUpright, { color, fontSize: 13, lineHeight: 16 }]}>
        ▸
      </Text>
    </Animated.View>
  )
}

// What a row opens: it fades in and drops the last 4 dp into place (160 ms) as
// it mounts. No height animation (unreliable on Android here). Under Reduce
// Motion a 100 ms fade, no travel.
export function Reveal({ children, style }: { children: ReactNode; style?: object }) {
  const reduce = useReducedMotion()
  const shown = useSharedValue(0)
  useEffect(() => {
    shown.value = withTiming(1, { duration: reduce ? 100 : 160, easing: Easing.out(Easing.cubic) })
  }, [reduce, shown])
  const anim = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateY: reduce ? 0 : -4 * (1 - shown.value) }],
  }))
  return (
    <Animated.View collapsable={false} style={[style, anim]}>
      {children}
    </Animated.View>
  )
}

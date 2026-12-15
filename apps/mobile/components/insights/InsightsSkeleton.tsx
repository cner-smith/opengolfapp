import { useEffect, type ReactNode } from 'react'
import { View } from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated'
import Svg, { Line } from 'react-native-svg'
import { PaperTile } from '../paper/Section'
import { P } from '../paper/tokens'

// Insights' cold-open placeholders (web stats Section.tsx Skeleton): the page's
// shape in paper, breathing 0.6 to 0.85 over 1.2 s. Reduce Motion: still, 0.7.
function Breathe({ children }: { children: ReactNode }) {
  const reduce = useReducedMotion()
  const o = useSharedValue(reduce ? 0.7 : 0.6)
  useEffect(() => {
    if (reduce) {
      o.value = 0.7
      return
    }
    o.value = withRepeat(withTiming(0.85, { duration: 1200, easing: Easing.inOut(Easing.sin) }), -1, true)
  }, [reduce, o])
  const style = useAnimatedStyle(() => ({ opacity: o.value }))
  return (
    <Animated.View accessibilityLabel="Loading" accessibilityState={{ busy: true }} style={style}>
      {children}
    </Animated.View>
  )
}

const BLOCK = '#EBE5D6'

export function StatsSkeleton() {
  return (
    <Breathe>
      <View style={{ borderTopWidth: 1, borderColor: P.ink, paddingTop: 14 }}>
        <View style={{ height: 22, width: 180, backgroundColor: BLOCK, marginBottom: 16 }} />
        <View style={{ height: 14, width: '60%', backgroundColor: BLOCK, marginBottom: 20 }} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
          {[0, 1, 2, 3].map((i) => (
            <PaperTile key={i} style={{ flexGrow: 1, flexBasis: '40%' }} innerStyle={{ height: 96 }}>
              <View />
            </PaperTile>
          ))}
        </View>
      </View>
    </Breathe>
  )
}

// The Patterns chart's frame before its shots land: an empty grid in pencil.
const GRID = [0.25, 0.5, 0.75]

export function ChartSkeleton({ size }: { size: number }) {
  return (
    <Breathe>
      <Svg width={size} height={size}>
        {GRID.map((f) => (
          <Line key={`v${f}`} x1={size * f} x2={size * f} y1={0} y2={size} stroke={P.graphite} strokeOpacity={0.3} strokeWidth={1} />
        ))}
        {GRID.map((f) => (
          <Line key={`h${f}`} x1={0} x2={size} y1={size * f} y2={size * f} stroke={P.graphite} strokeOpacity={0.3} strokeWidth={1} />
        ))}
      </Svg>
    </Breathe>
  )
}

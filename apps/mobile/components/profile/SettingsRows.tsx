import { useEffect, useState, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated'
import Svg, { Path } from 'react-native-svg'
import { PressableTouch } from '../ui/PressableTouch'
import { SectionHead } from '../paper/Section'
import { FONT_CAP, P } from '../paper/tokens'
import { TYPE } from '../../lib/typography'

// Profile's settings rows, out of profile.tsx for the 1000-line cap.

export function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <View style={{ marginBottom: 28 }}>
      <SectionHead title={title} style={{ marginBottom: note ? 2 : 0 }} />
      {note ? (
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13, lineHeight: 19, marginBottom: 4 }]}>
          {note}
        </Text>
      ) : null}
      {children}
    </View>
  )
}

const OPEN_MS = 220
/** How long a row takes to close; opening another row waits this long. */
export const CLOSE_MS = 160

// A 10 dp chevron drawn at Epilogue's stem weight; it turns over (200 ms,
// ease-out) while its row is open. Reduce Motion: it flips.
function Chevron({ open }: { open: boolean }) {
  const reduce = useReducedMotion()
  const turn = useSharedValue(open ? 180 : 0)
  useEffect(() => {
    turn.value = reduce ? (open ? 180 : 0) : withTiming(open ? 180 : 0, { duration: 200, easing: Easing.out(Easing.cubic) })
  }, [open, reduce, turn])
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value}deg` }] }))
  return (
    <Animated.View style={style}>
      <Svg width={10} height={10} viewBox="0 0 10 10">
        <Path d="M1.5 3.5 5 7 8.5 3.5" stroke={P.ink45} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      </Svg>
    </Animated.View>
  )
}

// A row's editor, opening to its measured height (220 ms, out-cubic) with its
// content fading in from 80 ms, and closing in 160 ms. The content stays
// mounted until the close has played. Reduce Motion: it appears and goes.
function Panel({ open, children }: { open: boolean; children: ReactNode }) {
  const reduce = useReducedMotion()
  const [mounted, setMounted] = useState(open)
  const [height, setHeight] = useState(0)
  const grow = useSharedValue(open ? 1 : 0)
  const shown = useSharedValue(open ? 1 : 0)
  if (open && !mounted) setMounted(true)
  useEffect(() => {
    if (reduce) {
      grow.value = open ? 1 : 0
      shown.value = open ? 1 : 0
      if (!open) setMounted(false)
      return
    }
    if (open) {
      grow.value = withTiming(1, { duration: OPEN_MS, easing: Easing.out(Easing.cubic) })
      shown.value = withDelay(80, withTiming(1, { duration: OPEN_MS - 80 }))
      return
    }
    grow.value = withTiming(0, { duration: CLOSE_MS, easing: Easing.out(Easing.cubic) })
    shown.value = withTiming(0, { duration: CLOSE_MS / 2 })
    const t = setTimeout(() => setMounted(false), CLOSE_MS)
    return () => clearTimeout(t)
  }, [open, reduce, grow, shown])
  const outer = useAnimatedStyle(() => ({ height: height * grow.value }))
  const inner = useAnimatedStyle(() => ({ opacity: shown.value }))
  if (!mounted) return null
  return (
    <Animated.View style={[{ overflow: 'hidden' }, outer]}>
      {/* Laid out at full height off the flow, so it can be measured while the
          outer view grows round it. */}
      <Animated.View
        style={[{ position: 'absolute', left: 0, right: 0, top: 0, paddingBottom: 16 }, inner]}
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
      >
        {children}
      </Animated.View>
    </Animated.View>
  )
}

// A settings row: plain label left, the current value right. Tapping opens
// its editor underneath (one at a time).
export function Row({
  label,
  value,
  serifValue,
  open,
  onToggle,
  first,
  children,
}: {
  label: string
  value: string
  serifValue?: boolean
  open: boolean
  onToggle: () => void
  first?: boolean
  children: ReactNode
}) {
  return (
    <View style={{ borderTopWidth: first ? 0 : 1, borderColor: P.line }}>
      <PressableTouch
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${value}`}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={rowStyle}
      >
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 15 }]}>
          {label}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
          <Text
            maxFontSizeMultiplier={FONT_CAP}
            numberOfLines={1}
            style={[
              serifValue ? TYPE.serifUpright : TYPE.body,
              { color: serifValue ? P.ink : P.inkDim, fontSize: serifValue ? 18 : 15, flexShrink: 1, textAlign: 'right' },
            ]}
          >
            {value}
          </Text>
          <Chevron open={open} />
        </View>
      </PressableTouch>
      <Panel open={open}>{children}</Panel>
    </View>
  )
}

// A row that goes somewhere: '↗' alone when it leaves the app, '›' alone when
// it opens a screen or a sheet in it.
export function NavRow({
  label,
  value,
  external,
  danger,
  first,
  onPress,
}: {
  label: string
  value?: string
  external?: boolean
  danger?: boolean
  first?: boolean
  onPress: () => void
}) {
  return (
    <PressableTouch
      accessibilityRole={external ? 'link' : 'button'}
      accessibilityLabel={external ? `${label}, opens outside the app` : label}
      onPress={onPress}
      style={[rowStyle, { borderTopWidth: first ? 0 : 1, borderColor: P.line }]}
    >
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: danger ? P.neg : P.ink, fontSize: 15 }]}>
        {label}
      </Text>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 15 }]}>
        {value ? `${value}  ` : ''}
        {danger ? '' : external ? '↗' : '›'}
      </Text>
    </PressableTouch>
  )
}

export function Chips({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{children}</View>
}

export function Hint({ children }: { children: ReactNode }) {
  return (
    <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, lineHeight: 17, marginTop: 8 }]}>
      {children}
    </Text>
  )
}

const rowStyle = {
  minHeight: 52,
  flexDirection: 'row' as const,
  alignItems: 'center' as const,
  justifyContent: 'space-between' as const,
  gap: 16,
  paddingVertical: 12,
}

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { haptic } from '../../lib/haptics'
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type Insets,
  type StyleProp,
  type TextStyle,
  type ViewProps,
  type ViewStyle,
} from 'react-native'
import Animated, { Easing, interpolateColor, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import { TYPE } from '../../lib/typography'
import { FONT_CAP, LEDGE, MAP_FONT_CAP, MAP_KEY, P, R, scaledLine } from './tokens'

const GRAIN = require('../../assets/grain.png')

// Opaque paper (chrome / raised) with the 128 px grain tile. Never on glass:
// over imagery the grain reads as dirt (§1).
export function PaperSurface({
  fill = P.chrome,
  style,
  children,
  ...rest
}: ViewProps & { fill?: string }) {
  return (
    <View {...rest} style={[{ backgroundColor: fill }, style]}>
      <Image
        source={GRAIN}
        resizeMode="repeat"
        style={[StyleSheet.absoluteFill, { width: undefined, height: undefined }]}
      />
      {children}
    </View>
  )
}

// Hard offset shadow (no blur) for map tags, the ⋮ menu and dialogs (§0.3).
// Android `elevation` blurs, so it's a flat sibling block behind the child.
export function HardShadow({
  dx = 2,
  dy = 2,
  style,
  children,
}: {
  dx?: number
  dy?: number
  style?: StyleProp<ViewStyle>
  children: ReactNode
}) {
  return (
    <View style={style}>
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: dx,
          top: dy,
          right: -dx,
          bottom: -dy,
          backgroundColor: P.tagShadow,
          borderRadius: R,
        }}
      />
      {children}
    </View>
  )
}

type Tone = 'raised' | 'primary' | 'danger'

const TONES: Record<Tone, { face: string; pressed: string; edge: string; shade: string }> = {
  raised: { face: P.raised, pressed: P.well, edge: P.ink, shade: P.shade },
  primary: { face: P.forest, pressed: P.forestPressed, edge: P.forestEdge, shade: 'rgba(0,0,0,.35)' },
  danger: { face: P.neg, pressed: '#8E3223', edge: P.negEdge, shade: 'rgba(0,0,0,.35)' },
}

export interface KeyProps {
  onPress?: () => void
  /** Held past the long-press delay (a stepper's repeat); onPress won't follow. */
  onLongPress?: () => void
  /** The finger lifted or slid off (ends a repeat). */
  onRelease?: () => void
  accessibilityLabel: string
  tone?: Tone
  /** Border + ledge colour override (the OB callout's brick edge). */
  edge?: string
  borderWidth?: number
  /** Toggle held down: well face, 2 dp rim, sitting on its ledge. */
  latched?: boolean
  disabled?: boolean
  hitSlop?: number | Insets
  /** How far the finger may drift before the press cancels. */
  pressRetentionOffset?: number | Insets
  /** Fill a row-stretched outer box (a bottom row of keys of unequal text
   *  height). Opt-in: a growing face inside a ScrollView column measured
   *  to hundreds of dp tall. */
  stretch?: boolean
  style?: StyleProp<ViewStyle>
  faceStyle?: StyleProp<ViewStyle>
  /** The press-in haptic. Off where onPress fires the moment's own haptic
   *  (confirm, toggle, penalty): iOS can't cancel a played impact, so both
   *  would land as a double pulse. */
  pressHaptic?: boolean
  /** Multi-select toggle: announce as a checkbox (checked) instead of a
   *  selected button. */
  checkbox?: boolean
  accessibilityHint?: string
  /** A key over the live map (#1468): the MAP_KEY see-through face on a thin
   *  ink strip instead of the solid ledge block. */
  glass?: boolean
  children: ReactNode
}

// Letterpress key (§1 "RN recipe (ledge)"): a face standing on a hard 3 dp
// ledge; pressing sinks the face onto it. The ledge is a separate block under
// the face so the key's layout box never changes while it moves.
export function Key({
  onPress,
  onLongPress,
  onRelease,
  accessibilityLabel,
  accessibilityHint,
  tone = 'raised',
  edge,
  borderWidth = 1,
  latched = false,
  disabled = false,
  hitSlop,
  pressRetentionOffset,
  stretch = false,
  style,
  faceStyle,
  pressHaptic = true,
  checkbox = false,
  glass = false,
  children,
}: KeyProps) {
  const [pressed, setPressed] = useState(false)
  const t = TONES[tone]
  const down = pressed || latched || disabled
  const edgeColor = disabled ? P.ink35 : glass && !latched ? MAP_KEY.edge : edge ?? t.edge
  const face = glass ? MAP_KEY.face : t.face
  const facePressed = glass ? MAP_KEY.pressed : t.pressed
  // Motion (§15): press-in sinks 3 dp in 40 ms (out-quad), release rises in
  // 110 ms (out-cubic); the face colour swaps at once. A latch sinks in
  // 120 ms (out-cubic) and darkens over 75 ms; unlatching rises in 90 ms.
  const sink = useSharedValue(latched || disabled ? 1 : 0)
  const tint = useSharedValue(latched ? 1 : 0)
  // The key's own tap can latch it before onPressOut runs; that handler's
  // `latched` is from the render before, so it read false and undid the
  // latch's sink and tint (#1187). Read the latest value instead.
  const latchedRef = useRef(latched)
  latchedRef.current = latched
  // A key that becomes possible rises onto its ledge (120 ms, out-cubic), so
  // the moment is seen; reduce motion: it's simply up.
  const reduceMotion = useReducedMotion()
  const wasDisabled = useRef(disabled)
  useEffect(() => {
    const enabling = wasDisabled.current && !disabled
    wasDisabled.current = disabled
    if (disabled) {
      sink.value = 1
      return
    }
    sink.value = latched
      ? withTiming(1, { duration: 120, easing: Easing.out(Easing.cubic) })
      : enabling
        ? reduceMotion
          ? 0
          : withTiming(0, { duration: 120, easing: Easing.out(Easing.cubic) })
        : withTiming(0, { duration: 90, easing: Easing.in(Easing.quad) })
    tint.value = withTiming(latched ? 1 : 0, { duration: 75 })
  }, [latched, disabled, sink, tint, reduceMotion])
  const faceMotion = useAnimatedStyle(() => ({
    transform: [{ translateY: sink.value * LEDGE }],
    backgroundColor: disabled ? (glass ? MAP_KEY.face : P.chrome) : interpolateColor(tint.value, [0, 1], [face, facePressed]),
  }))
  return (
    <Pressable
      accessibilityRole={checkbox ? 'checkbox' : 'button'}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={checkbox ? { disabled, checked: latched } : { disabled, selected: latched }}
      disabled={disabled || !onPress}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={() => {
        if (pressHaptic) haptic('press')
        setPressed(true)
        tint.value = 1
        sink.value = withTiming(1, { duration: 40, easing: Easing.out(Easing.quad) })
      }}
      onPressOut={() => {
        setPressed(false)
        onRelease?.()
        if (latchedRef.current) return
        tint.value = 0
        sink.value = withTiming(0, { duration: 110, easing: Easing.out(Easing.cubic) })
      }}
      hitSlop={hitSlop}
      pressRetentionOffset={pressRetentionOffset}
      style={[{ paddingBottom: LEDGE }, style]}
    >
      {!disabled && (
        <View
          style={
            glass
              ? {
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: LEDGE - MAP_KEY.ledge,
                  height: MAP_KEY.ledge,
                  backgroundColor: edgeColor,
                  borderBottomLeftRadius: R,
                  borderBottomRightRadius: R,
                }
              : {
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
                  top: LEDGE,
                  backgroundColor: edgeColor,
                  borderRadius: R,
                }
          }
        />
      )}
      <Animated.View
        style={[
          {
            flexGrow: stretch ? 1 : 0,
            borderRadius: R,
            borderWidth: latched ? 2 : glass ? StyleSheet.hairlineWidth : borderWidth,
            borderColor: edgeColor,
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
          },
          faceStyle,
          faceMotion,
        ]}
      >
        {down && !disabled && (
          <View
            style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, backgroundColor: t.shade }}
          />
        )}
        {children}
      </Animated.View>
    </Pressable>
  )
}

// Key label in the right ink for the key's state.
export function KeyText({
  children,
  tone = 'raised',
  bold,
  disabled,
  size = 14,
  style,
  numberOfLines,
  fit,
  adjustsFontSizeToFit,
}: {
  children: ReactNode
  tone?: Tone
  bold?: boolean
  disabled?: boolean
  size?: number
  style?: StyleProp<TextStyle>
  numberOfLines?: number
  /** A one-line label over the map: capped at MAP_FONT_CAP and shrunk to fit. */
  fit?: boolean
  adjustsFontSizeToFit?: boolean
}) {
  return (
    <Text maxFontSizeMultiplier={fit ? MAP_FONT_CAP : FONT_CAP}
      numberOfLines={fit ? 1 : numberOfLines}
      adjustsFontSizeToFit={fit || adjustsFontSizeToFit}
      minimumFontScale={fit ? 0.85 : undefined}
      style={[
        bold ? TYPE.bodyBold : TYPE.body,
        {
          fontSize: size,
          lineHeight: scaledLine(size, 1.15, fit ? MAP_FONT_CAP : FONT_CAP),
          textAlign: 'center',
          color: disabled ? P.ink35 : tone === 'raised' ? P.ink : P.raised,
        },
        style,
      ]}
    >
      {children}
    </Text>
  )
}

export interface RockerOption<T extends string> {
  value: T
  label: string
  /** Optional glyph drawn above the label. */
  icon?: (active: boolean) => ReactNode
  accessibilityLabel?: string
  /** A half that can't be chosen yet (dimmed, no ledge). */
  disabled?: boolean
}

// One object, several halves (§5): inactive halves stand proud on an inner
// 3 dp ledge, the active half is pressed in. `clearable` lets a second tap on
// the active half clear it (every picker axis is nullable, §19.9).
export function Rocker<T extends string>({
  options,
  value,
  onChange,
  clearable = false,
  height = 44,
  fontSize = 14,
  iconBeside = false,
  onDark = false,
  style,
}: {
  options: RockerOption<T>[]
  value: T | null
  onChange: (v: T | null) => void
  clearable?: boolean
  height?: number
  fontSize?: number
  /** Glyph left of the label instead of above it. */
  iconBeside?: boolean
  /** On a near-black band the idle white halves outshine the pressed one
   *  (#1652): idle faces drop to chrome 88% with an ink-dim label. */
  onDark?: boolean
  style?: StyleProp<ViewStyle>
}) {
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          borderWidth: 1,
          borderColor: P.ink,
          borderRadius: R,
          overflow: 'hidden',
          backgroundColor: onDark ? 'transparent' : P.raised,
        },
        style,
      ]}
    >
      {options.map((o, i) => {
        const on = o.value === value
        const stacked = o.icon && !iconBeside
        return (
          <Pressable
            key={o.value}
            accessibilityRole="button"
            accessibilityLabel={o.accessibilityLabel ?? o.label}
            accessibilityState={{ selected: on, disabled: !!o.disabled }}
            disabled={o.disabled}
            onPressIn={() => haptic('press')}
            onPress={() => onChange(on ? (clearable ? null : o.value) : o.value)}
            style={{
              flex: 1,
              minHeight: height,
              paddingHorizontal: 2,
              paddingTop: stacked ? 3 : 0,
              paddingBottom: stacked ? 5 : 0,
              flexDirection: iconBeside ? 'row' : 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: iconBeside ? 5 : 1,
              backgroundColor: on ? P.well : o.disabled ? P.chrome : onDark ? 'rgba(242,238,229,0.88)' : P.raised,
              borderLeftWidth: i === 0 ? 0 : 1,
              borderLeftColor: P.ink,
              opacity: o.disabled ? 0.45 : 1,
            }}
          >
            {on ? (
              <>
                <View
                  pointerEvents="none"
                  style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderWidth: 2, borderColor: P.ink }}
                />
                <View
                  pointerEvents="none"
                  style={{ position: 'absolute', top: 2, left: 2, right: 2, height: 3, backgroundColor: P.shade }}
                />
              </>
            ) : o.disabled ? null : (
              <View
                pointerEvents="none"
                style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: LEDGE, backgroundColor: P.ink }}
              />
            )}
            {o.icon?.(on)}
            <Text maxFontSizeMultiplier={FONT_CAP}
              style={[
                on ? TYPE.bodyBold : TYPE.body,
                { fontSize, lineHeight: Math.round(fontSize * (stacked ? 1.05 : 1.2)), color: onDark && !on ? P.inkDim : P.ink, textAlign: 'center' },
              ]}
            >
              {o.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

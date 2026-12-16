import { useEffect, useState, type ReactNode } from 'react'
import { PixelRatio, Pressable, Text, View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated'
import { TYPE } from '../../lib/typography'
import { Key, KeyText } from './Paper'
import { Icon } from './icons'
import { FONT_CAP, MAP_FONT_CAP, P, scaledLine } from './tokens'

// Footer pieces (#611 §6) shared by the live dock and the past-round footer:
// the voice line and the bottom row's keys.

// One friendly line inside the footer paper, with an optional trailing key.
export function Voice({
  children,
  trailing,
  minHeight = 34,
}: {
  children: ReactNode
  trailing?: ReactNode
  minHeight?: number
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: trailing ? 50 : minHeight,
        paddingTop: trailing ? 4 : 8,
        paddingRight: 2,
        paddingBottom: 2,
        paddingLeft: 4,
      }}
    >
      {/* lineHeight 22 holds an Em's Fraunces 17 (ascent + descent ≈ 21): at 18 Android's
          line-height span cut the descender ('yd'). */}
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { flex: 1, fontSize: 14, lineHeight: scaledLine(14, 22 / 14), color: P.ink }]}>{children}</Text>
      {trailing}
    </View>
  )
}

export function Em({ children }: { children: ReactNode }) {
  return <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 17 }]}>{children}</Text>
}

// §6 no-pin line; the whole line opens Pin mode.
export function NoPinVoice({ onPress }: { onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="No flag yet. Set the pin." onPress={onPress}>
      <Voice trailing={<Icon.next size={22} color={P.warn} />}>
        No flag yet —{' '}
        <Text maxFontSizeMultiplier={FONT_CAP} style={{ textDecorationLine: 'underline', textDecorationColor: P.warn, textDecorationStyle: 'solid' }}>
          set the pin
        </Text>{' '}
        and I’ll show your distance, odds and pattern.
      </Voice>
    </Pressable>
  )
}

// 76×44 key trailing a voice line (Cancel, Undo, OB).
export function SmallKey({
  label,
  onPress,
  color,
  a11y,
  pressHaptic,
  disabled,
}: {
  label: string
  onPress: () => void
  color?: string
  a11y?: string
  pressHaptic?: boolean
  disabled?: boolean
}) {
  return (
    <Key accessibilityLabel={a11y ?? label} onPress={onPress} pressHaptic={pressHaptic} disabled={disabled} faceStyle={{ width: 76, height: 44 }}>
      <KeyText style={color ? { color } : undefined}>{label}</KeyText>
    </Key>
  )
}

// LIV-01: past the map cap, the dock trades key padding for label room.
const largeText = () => PixelRatio.getFontScale() > MAP_FONT_CAP

export function Secondary({
  label,
  onPress,
  disabled,
  color,
  icon,
  a11y,
  pressHaptic,
  caption,
  even,
}: {
  label: string
  onPress: () => void
  disabled?: boolean
  /** Label ink, e.g. `neg` for a destructive terminal action. */
  color?: string
  icon?: ReactNode
  a11y?: string
  pressHaptic?: boolean
  /** A small line under the label, e.g. why it's disabled. */
  caption?: string
  /** A quarter of the row whatever the label says, so a label or caption
   *  change never moves the neighbours. Two of these beside a Primary leave
   *  it the 45% it needs at 360 dp. */
  even?: boolean
}) {
  return (
    <Key
      accessibilityLabel={a11y ?? label}
      onPress={onPress}
      pressHaptic={pressHaptic}
      disabled={disabled}
      stretch
      style={[{ flexShrink: 1, maxWidth: 120 }, even && { flexBasis: '25%' }]}
      faceStyle={{ minHeight: 49, paddingHorizontal: largeText() ? 6 : 10, paddingVertical: 3, flexDirection: 'row', gap: 6 }}
    >
      {icon}
      <View style={{ flexShrink: 1, alignItems: 'center' }}>
        {/* A one-word label keeps to one line and shrinks to fit instead of
            breaking mid-word ("Remov/e"); Android only shrinks while the text
            needs more than numberOfLines lines. */}
        <KeyText
          disabled={disabled}
          numberOfLines={/\s/.test(label) ? 2 : 1}
          adjustsFontSizeToFit
          style={color && !disabled ? { color } : undefined}
        >
          {label}
        </KeyText>
        {caption ? (
          // One line, shrunk to fit: a wrapped caption pressed on the key's
          // bottom edge (#1843).
          <KeyText disabled={disabled} size={11} fit>
            {caption}
          </KeyText>
        ) : null}
      </View>
    </Key>
  )
}

export function Primary({
  label,
  sub,
  onPress,
  disabled,
  plus,
  a11y,
  pressHaptic,
}: {
  label: string
  sub?: string
  onPress: () => void
  disabled?: boolean
  /** Leading + glyph ("Add shot"). */
  plus?: boolean
  a11y?: string
  pressHaptic?: boolean
}) {
  // LIV-01: at large text the subline goes rather than cut 'Mark my ball'.
  // The label still says it to screen readers.
  const shownSub = largeText() ? undefined : sub
  return (
    <Key
      pressHaptic={pressHaptic}
      accessibilityLabel={a11y ?? (sub ? `${label} ${sub}` : label)}
      tone="primary"
      onPress={onPress}
      disabled={disabled}
      stretch
      // Grows into the row (§6: flex 1) from its natural width, and shrinks no
      // further than 45%: as a flex:1 leftover it wrapped "Mark my ball" to
      // four lines at 1.3×, and a 60% cap left two-button rows short of the edge.
      // At large text the floor drops to 36% so two keys beside it keep room
      // for their longest word (at 45% 'Re-place' and 'Missed' broke mid-word).
      style={{ flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: largeText() ? '36%' : '45%' }}
      faceStyle={{ minHeight: 49, paddingHorizontal: 8, paddingVertical: 3 }}
    >
      <LabelSwap
        id={`${label}|${shownSub ?? ''}`}
        render={(l) => {
          const [text, subText] = l.split('|')
          return (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                {plus && <Icon.plus size={18} color={disabled ? P.ink35 : P.raised} />}
                <KeyText tone="primary" bold size={16} disabled={disabled} numberOfLines={2} style={{ flexShrink: 1 }}>
                  {text}
                </KeyText>
              </View>
              {subText ? (
                <KeyText tone="primary" size={12} style={{ opacity: 0.9 }}>
                  {subText}
                </KeyText>
              ) : null}
            </>
          )
        }}
      />
    </Key>
  )
}

// Primary label swap (§15): the old label lifts 5 dp and fades in 60 ms; the
// new one rises from +5 dp and fades in over 110 ms (out-cubic), from 40 ms.
// Each label mounts fresh (keyed), so Android never re-lays out old text.
function LabelSwap({ id, render }: { id: string; render: (id: string) => ReactNode }) {
  const [labels, setLabels] = useState({ cur: id, old: null as string | null, n: 0 })
  const inP = useSharedValue(1)
  const outP = useSharedValue(1)
  useEffect(() => {
    if (id === labels.cur) return
    setLabels((l) => ({ cur: id, old: l.cur, n: l.n + 1 }))
    outP.value = 0
    outP.value = withTiming(1, { duration: 60 })
    inP.value = 0
    inP.value = withDelay(40, withTiming(1, { duration: 110, easing: Easing.out(Easing.cubic) }))
  }, [id, labels.cur, inP, outP])
  const inStyle = useAnimatedStyle(() => ({ opacity: inP.value, transform: [{ translateY: (1 - inP.value) * 5 }] }))
  const outStyle = useAnimatedStyle(() => ({ opacity: 1 - outP.value, transform: [{ translateY: -5 * outP.value }] }))
  return (
    <>
      <Animated.View key={`in${labels.n}`} style={[{ alignItems: 'center' }, inStyle]}>
        {render(labels.cur)}
      </Animated.View>
      {labels.old != null && (
        <Animated.View
          key={`out${labels.n}`}
          pointerEvents="none"
          style={[{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }, outStyle]}
        >
          {render(labels.old)}
        </Animated.View>
      )}
    </>
  )
}

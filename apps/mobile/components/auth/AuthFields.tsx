import { useEffect, useState, type ReactNode, type Ref } from 'react'
import { Text, TextInput, View, type TextInputProps } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated'
import { FONT, TYPE } from '../../lib/typography'
import { haptic } from '../../lib/haptics'
import { PressableTouch } from '../ui/PressableTouch'
import { FONT_CAP, P, R } from '../paper/tokens'

// The sign in / sign up masthead and fields, shared by both screens.

// The masthead over the tile (ONB-07): the 'oga.' monogram (Fraunces italic
// 56, the period in forest as on the brand icon), then an ink rule. On mount
// the monogram fades in dropping 4 px (220 ms) and the rule draws left to
// right (280 ms, 60 ms after). Reduce motion: both simply there.
export function Masthead() {
  const reduceMotion = useReducedMotion()
  const mark = useSharedValue(reduceMotion ? 1 : 0)
  const rule = useSharedValue(reduceMotion ? 1 : 0)
  useEffect(() => {
    if (reduceMotion) return
    mark.value = withTiming(1, { duration: 220, easing: Easing.out(Easing.cubic) })
    rule.value = withDelay(60, withTiming(1, { duration: 280, easing: Easing.out(Easing.cubic) }))
  }, [mark, rule, reduceMotion])
  const markStyle = useAnimatedStyle(() => ({ opacity: mark.value, transform: [{ translateY: -4 * (1 - mark.value) }] }))
  const ruleStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: rule.value }] }))
  return (
    <View style={{ marginBottom: 22 }}>
      <Animated.Text
        accessibilityRole="header"
        accessibilityLabel="OGA"
        maxFontSizeMultiplier={FONT_CAP}
        style={[{ fontFamily: FONT.serifItalic, fontSize: 56, letterSpacing: -1, color: P.ink }, markStyle]}
      >
        oga<Text style={{ color: P.forest }}>.</Text>
      </Animated.Text>
      <Animated.View style={[{ height: 1, backgroundColor: P.ink, marginTop: 4, transformOrigin: 'left' }, ruleStyle]} />
    </View>
  )
}

// The tile's title and its one-line sub, as web's AuthTitle.
export function AuthTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <View style={{ marginBottom: 18 }}>
      <Text accessibilityRole="header" maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 26, lineHeight: 32 }]}>
        {children}
      </Text>
      {sub && (
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 15, lineHeight: 21, marginTop: 4 }]}>
          {sub}
        </Text>
      )}
    </View>
  )
}

export function FieldLabel({ children }: { children: ReactNode }) {
  return (
    <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginBottom: 6 }]}>
      {children}
    </Text>
  )
}

type InputProps = Omit<TextInputProps, 'style'> & {
  ref?: Ref<TextInput>
  marginBottom?: number
  /** The field an error is about: a brick border. */
  invalid?: boolean
}

export function AuthInput({ ref, marginBottom = 12, invalid = false, ...rest }: InputProps) {
  return (
    <TextInput
      ref={ref}
      maxFontSizeMultiplier={FONT_CAP}
      {...rest}
      style={[inputStyle, { marginBottom }, invalid && { borderColor: P.neg }]}
    />
  )
}

// Web's PasswordInput (AuthSpread.tsx): a Show / Hide key inside the field's
// right edge.
export function PasswordInput({ ref, marginBottom = 12, invalid = false, ...rest }: InputProps) {
  const [shown, setShown] = useState(false)
  return (
    <View style={{ marginBottom, justifyContent: 'center' }}>
      <TextInput
        ref={ref}
        maxFontSizeMultiplier={FONT_CAP}
        autoCapitalize="none"
        autoCorrect={false}
        {...rest}
        secureTextEntry={!shown}
        style={[inputStyle, { marginBottom: 0, paddingRight: 56 }, invalid && { borderColor: P.neg }]}
      />
      <PressableTouch
        accessibilityRole="button"
        accessibilityLabel={shown ? 'Hide password' : 'Show password'}
        onPress={() => {
          haptic('tick')
          setShown((v) => !v)
        }}
        style={{ position: 'absolute', right: 0, width: 52, height: 44, alignItems: 'center', justifyContent: 'center' }}
      >
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13 }]}>
          {shown ? 'Hide' : 'Show'}
        </Text>
      </PressableTouch>
    </View>
  )
}

// The switch between sign in and sign up (ONB-18), styled as web's: the
// lead in ink-dim, the link in ink, underlined, on a 44 dp target.
export function SwitchLink({ lead, label, onPress }: { lead: string; label: string; onPress: () => void }) {
  return (
    <PressableTouch
      accessibilityRole="link"
      accessibilityLabel={`${lead} ${label}`}
      onPress={onPress}
      style={{ alignSelf: 'center', justifyContent: 'center', minHeight: 44, paddingVertical: 12, paddingHorizontal: 8, marginTop: 6 }}
    >
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 14, textAlign: 'center' }]}>
        {lead} <Text style={{ color: P.ink, textDecorationLine: 'underline' }}>{label}</Text>
      </Text>
    </PressableTouch>
  )
}

// Why the primary key is still down (ONB-03): the captcha. 'Checking…' while
// the widget loads, then the ask.
export function CaptchaWait({ loaded, then }: { loaded: boolean; then: string }) {
  return (
    <Text maxFontSizeMultiplier={FONT_CAP} accessibilityLiveRegion="polite" style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginTop: 8 }]}>
      {loaded ? `Tick the box above, then ${then}.` : 'Checking…'}
    </Text>
  )
}

// An auth error in brick, fading in (160 ms; reduce motion: there at once),
// announced politely, with the way out as a link when there is one. Key it
// by the text so a new error fades in again.
export function ErrorLine({ text, action }: { text: string; action?: { label: string; onPress: () => void } | null }) {
  const reduceMotion = useReducedMotion()
  const opacity = useSharedValue(reduceMotion ? 1 : 0)
  useEffect(() => {
    opacity.value = withTiming(1, { duration: reduceMotion ? 0 : 160 })
  }, [opacity, reduceMotion])
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }))
  return (
    <Animated.View style={[{ marginBottom: 10 }, style]} accessibilityLiveRegion="polite">
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.neg, fontSize: 13, lineHeight: 18 }]}>
        {text}
      </Text>
      {action && (
        <PressableTouch accessibilityRole="link" onPress={action.onPress} hitSlop={12} style={{ alignSelf: 'flex-start', paddingVertical: 6 }}>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 13, textDecorationLine: 'underline' }]}>
            {action.label}
          </Text>
        </PressableTouch>
      )}
    </Animated.View>
  )
}

const inputStyle = {
  backgroundColor: P.raised,
  borderWidth: 1,
  borderColor: P.ink,
  borderRadius: R,
  paddingHorizontal: 12,
  paddingVertical: 11,
  fontSize: 15,
  color: P.ink,
  fontFamily: FONT.body,
} as const

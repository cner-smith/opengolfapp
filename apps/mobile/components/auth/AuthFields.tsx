import { useEffect, useState, type ReactNode, type Ref } from 'react'
import { Text, TextInput, View, type TextInputProps } from 'react-native'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import { FONT, TYPE } from '../../lib/typography'
import { haptic } from '../../lib/haptics'
import { PressableTouch } from '../ui/PressableTouch'
import { FONT_CAP, P, R } from '../paper/tokens'

// The sign in / sign up fields, shared by both screens.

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

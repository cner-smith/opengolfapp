import { useState, type ReactNode, type Ref } from 'react'
import { Text, TextInput, View, type TextInputProps } from 'react-native'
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

type InputProps = Omit<TextInputProps, 'style'> & { ref?: Ref<TextInput>; marginBottom?: number }

export function AuthInput({ ref, marginBottom = 12, ...rest }: InputProps) {
  return <TextInput ref={ref} maxFontSizeMultiplier={FONT_CAP} {...rest} style={[inputStyle, { marginBottom }]} />
}

// Web's PasswordInput (AuthSpread.tsx): a Show / Hide key inside the field's
// right edge.
export function PasswordInput({ ref, marginBottom = 12, ...rest }: InputProps) {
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
        style={[inputStyle, { marginBottom: 0, paddingRight: 56 }]}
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

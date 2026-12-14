import { useCallback } from 'react'
import { StatusBar, Text, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { TYPE } from '../../lib/typography'
import { FONT_CAP } from '../paper/tokens'
import { PressableTouch } from './PressableTouch'

interface AppBarProps {
  eyebrow?: string
  title: string
  right?: React.ReactNode
  /** The way back, named for where it goes ('Practice', 'Learn'). */
  back?: { label: string; onPress: () => void }
}

export function AppBar({ eyebrow, title, right, back }: AppBarProps) {
  const insets = useSafeAreaInsets()
  // The bar is near-black in both themes, so its status icons stay light; the
  // root's `auto` gave dark-on-dark in light mode. Tab screens stay mounted,
  // so push/pop on focus (same as the round screen).
  useFocusEffect(
    useCallback(() => {
      const entry = StatusBar.pushStackEntry({ barStyle: 'light-content', animated: true })
      return () => StatusBar.popStackEntry(entry)
    }, []),
  )
  return (
    <View
      style={{
        backgroundColor: '#1C211C',
        paddingTop: insets.top + 14,
        paddingBottom: 14,
        paddingHorizontal: 18,
        flexDirection: 'row',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
      }}
    >
      {/* flex + gap so a long title wraps instead of running under `right`. */}
      <View style={{ flex: 1, marginRight: right || back ? 12 : 0 }}>
        {eyebrow && (
          <Text
            style={[
              TYPE.kicker,
              {
                color: 'rgba(242,238,229,0.45)',
                fontSize: 10,
                letterSpacing: 1.4,
                textTransform: 'uppercase',
                marginBottom: 4,
              },
            ]}
          >
            {eyebrow}
          </Text>
        )}
        <Text
          style={[
            TYPE.serifUpright,
            {
              color: '#F2EEE5',
              fontSize: 17,
            },
          ]}
        >
          {title}
        </Text>
      </View>
      {right}
      {back ? (
        <PressableTouch
          accessibilityRole="link"
          accessibilityLabel={`Back to ${back.label}`}
          onPress={back.onPress}
          hitSlop={12}
          // 44 tall to the finger; the negative margins keep the bar its height.
          style={{ minHeight: 44, marginVertical: -12, justifyContent: 'center' }}
        >
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: 'rgba(242,238,229,0.7)', fontSize: 13 }]}>
            ← {back.label}
          </Text>
        </PressableTouch>
      ) : null}
    </View>
  )
}

import { useCallback } from 'react'
import { StatusBar, Text, View } from 'react-native'
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated'
import { useFocusEffect } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { TYPE } from '../../lib/typography'
import { FONT_CAP } from '../paper/tokens'
import { PressableTouch } from './PressableTouch'

interface AppBarProps {
  title: string
  /** A second title that takes over as `shown` goes 0 → 1 (a crossfade). */
  scrolledTitle?: { text: string; shown: SharedValue<number> }
  right?: React.ReactNode
  /** The way back, named for where it goes ('Practice', 'Learn'). */
  back?: { label: string; onPress: () => void }
}

export function AppBar({ title, scrolledTitle, right, back }: AppBarProps) {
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
        <BarTitle title={title} scrolled={scrolledTitle} />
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

const TITLE_STYLE = [TYPE.serifUpright, { color: '#F2EEE5', fontSize: 17 }]

function BarTitle({ title, scrolled }: { title: string; scrolled?: AppBarProps['scrolledTitle'] }) {
  const out = useAnimatedStyle(() => ({ opacity: 1 - (scrolled?.shown.value ?? 0) }))
  const inn = useAnimatedStyle(() => ({ opacity: scrolled?.shown.value ?? 0 }))
  if (!scrolled) return <Text style={TITLE_STYLE}>{title}</Text>
  return (
    <View>
      <Animated.Text style={[TITLE_STYLE, out]}>{title}</Animated.Text>
      <Animated.Text numberOfLines={1} style={[TITLE_STYLE, { position: 'absolute', left: 0, right: 0, bottom: 0 }, inn]}>
        {scrolled.text}
      </Animated.Text>
    </View>
  )
}

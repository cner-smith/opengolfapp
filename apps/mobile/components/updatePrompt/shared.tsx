// The update prompt's shared pieces: the store link, the two kinds of
// action (the launch's key, a card's text actions) and the fade.
import { useEffect } from 'react'
import { Linking, Platform, Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated'
import { Key, KeyText } from '../paper/Paper'
import { FONT_CAP, P } from '../paper/tokens'
import { TYPE } from '../../lib/typography'

const STORE =
  Platform.OS === 'ios'
    ? { app: 'itms-apps://apps.apple.com/app/id6785314918', web: 'https://apps.apple.com/app/id6785314918' }
    : { app: 'market://details?id=app.opengolf.oga', web: 'https://play.google.com/store/apps/details?id=app.opengolf.oga' }

/** The store's OGA page: the store app, else its web page (a phone with no store app). */
export function openStore() {
  Linking.openURL(STORE.app).catch(() => Linking.openURL(STORE.web).catch(() => undefined))
}

export function UpdateKey({ style }: { style?: StyleProp<ViewStyle> }) {
  return (
    <Key accessibilityLabel="Update to 2.0" tone="primary" onPress={openStore} style={style} faceStyle={{ minHeight: 54 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: 8 }}>
        <KeyText tone="primary" bold size={16}>Update to 2.0</KeyText>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.raised, fontSize: 18 }]}>→</Text>
      </View>
    </Key>
  )
}

export function QuietLink({ label, onPress, color = P.inkDim, style }: { label: string; onPress: () => void; color?: string; style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} hitSlop={10} style={[{ minHeight: 44, justifyContent: 'center', alignSelf: 'center', paddingHorizontal: 16 }, style]}>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color, fontSize: 15 }]}>{label}</Text>
    </Pressable>
  )
}

/** A Home card's two actions: Update (forest text, not a second primary key: Start live round keeps that) and Later. */
export function CardActions({ onLater }: { onLater: () => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 10 }}>
      <Pressable accessibilityRole="button" onPress={openStore} hitSlop={10} style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.bodyBold, { color: P.forest, fontSize: 15 }]}>Update to 2.0</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={onLater} hitSlop={10} style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 14 }]}>Later</Text>
      </Pressable>
    </View>
  )
}

/** Fades up from 6 dp below. `delay` null waits; reduced motion shows it at once. */
export function FadeIn({ delay, children, style }: { delay: number | null; children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduce = useReducedMotion()
  const o = useSharedValue(reduce ? 1 : 0)
  useEffect(() => {
    if (reduce || delay == null) return
    o.value = withDelay(delay, withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) }))
  }, [delay, o, reduce])
  const s = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ translateY: (1 - o.value) * 6 }] }))
  return <Animated.View style={[s, style]}>{children}</Animated.View>
}

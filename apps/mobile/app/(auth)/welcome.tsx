import { useEffect, useRef, useState } from 'react'
import { BackHandler, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { useNavigation, useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { FONT } from '../../lib/typography'
import { haptic } from '../../lib/haptics'
import { P } from '../../components/paper/tokens'
import { useAuth } from '../../hooks/useAuth'
import { prefetchProfileGate } from '../../lib/profileGate'
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated'

// Post-login brand splash. login/signup `router.replace` here (not straight
// to /(app)) so the brand moment plays after EVERY login — the root layout
// doesn't remount on in-session navigation, so a root-level overlay could
// never fire post-login (#500). Forwards into the app when the hold
// completes, or immediately on tap.
//
// A press, not a fade (ONB-10): 'oga' is impressed (the plate meeting the
// paper), the forest period lands after it, the tagline writes on left to
// right, and the support line fades in. All of it inside 2 s.
const PRESS_AT = 150
const PRESS_MS = 260
const PERIOD_AT = PRESS_AT + PRESS_MS + 120
const PERIOD_MS = 200
const TAGLINE_AT = PERIOD_AT + PERIOD_MS + 40
const TAGLINE_MS = 420
const SUPPORT_AT = TAGLINE_AT + TAGLINE_MS
const SUPPORT_MS = 500
// The splash covers the profile read the app opens on (ONB-11): it holds
// until that read is back, at least MIN_HOLD (the motion's done) and at most
// MAX_HOLD.
const MIN_HOLD = 1800
const MAX_HOLD = 3500
const REDUCED_MOTION_HOLD = 1000

export default function Welcome() {
  const router = useRouter()
  const navigation = useNavigation()
  // A Google/Apple or email-link sign-in arrives as a deep link pushed over the
  // login screen, and replace only swaps the top screen, so login stayed under
  // Home and Back on Home went to it. Reset the root stack to Home instead.
  const entered = useRef(false)
  const enter = () => {
    if (entered.current) return
    entered.current = true
    const root = navigation.getParent()
    if (root) root.reset({ index: 0, routes: [{ name: '(app)' }] })
    else router.replace('/(app)')
  }
  const reducedMotion = useReducedMotion()

  const press = useSharedValue(reducedMotion ? 1 : 0)
  const period = useSharedValue(reducedMotion ? 1 : 0)
  const write = useSharedValue(reducedMotion ? 1 : 0)
  const supportOpacity = useSharedValue(reducedMotion ? 1 : 0)
  const [taglineW, setTaglineW] = useState(0)
  const [markBottom, setMarkBottom] = useState<number | undefined>(undefined)
  // Guards against a double-arm if the screen re-renders mid-motion.
  const started = useRef(false)
  const { user } = useAuth()
  const userId = user?.id
  const [gateRead, setGateRead] = useState(false)
  const [minHeld, setMinHeld] = useState(false)
  useEffect(() => {
    if (!userId) return
    let live = true
    void prefetchProfileGate(userId).finally(() => {
      if (live) setGateRead(true)
    })
    return () => {
      live = false
    }
  }, [userId])
  useEffect(() => {
    if (minHeld && gateRead && !reducedMotion) enter()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minHeld, gateRead])

  useEffect(() => {
    if (started.current) return
    started.current = true

    if (reducedMotion) {
      haptic('confirm')
      const t = setTimeout(enter, REDUCED_MOTION_HOLD)
      return () => clearTimeout(t)
    }
    press.value = withDelay(PRESS_AT, withTiming(1, { duration: PRESS_MS, easing: Easing.out(Easing.cubic) }))
    period.value = withDelay(
      PERIOD_AT,
      withTiming(1, { duration: PERIOD_MS, easing: Easing.bezier(0.34, 1.56, 0.64, 1) }),
    )
    write.value = withDelay(TAGLINE_AT, withTiming(1, { duration: TAGLINE_MS, easing: Easing.out(Easing.cubic) }))
    supportOpacity.value = withDelay(
      SUPPORT_AT,
      withTiming(1, { duration: SUPPORT_MS, easing: Easing.out(Easing.cubic) }),
    )
    // Haptics on the beats the eye sees: the plate's contact, the period landing.
    const timers = [
      setTimeout(() => haptic('press'), PRESS_AT + PRESS_MS),
      setTimeout(() => haptic('confirm'), PERIOD_AT + PERIOD_MS),
      setTimeout(() => setMinHeld(true), MIN_HOLD),
      setTimeout(enter, MAX_HOLD),
    ]
    return () => timers.forEach(clearTimeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Android hardware back during the splash forwards into the app rather than
  // popping to the (already-passed, now-authenticated) login screen.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      enter()
      return true
    })
    return () => sub.remove()
  }, [router])

  // Tap to skip — stop the motion, then forward.
  const handleSkip = () => {
    cancelAnimation(press)
    cancelAnimation(period)
    cancelAnimation(write)
    cancelAnimation(supportOpacity)
    enter()
  }

  const pressStyle = useAnimatedStyle(() => ({
    opacity: press.value,
    transform: [{ scale: 1.04 - 0.04 * press.value }],
  }))
  const periodStyle = useAnimatedStyle(() => ({
    opacity: period.value > 0 ? 1 : 0,
    transform: [{ translateY: -10 * (1 - period.value) }],
  }))
  // An ink cover slides off the tagline to the right, so it writes on left to right.
  const coverStyle = useAnimatedStyle(() => ({ transform: [{ translateX: write.value * taglineW }] }))
  const supportStyle = useAnimatedStyle(() => ({ opacity: supportOpacity.value }))

  return (
    <>
      <StatusBar style="light" animated />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Skip splash"
        onPress={handleSkip}
        style={styles.screen}
      >
        {/* 'oga.' alone sits dead centre, where the (app) gate's monogram
            waits, so the hand-off doesn't jump; the lines hang below it. */}
        <Animated.View
          style={[{ flexDirection: 'row', alignItems: 'baseline' }, pressStyle]}
          onLayout={(e) => setMarkBottom(e.nativeEvent.layout.y + e.nativeEvent.layout.height)}
        >
          <Text style={styles.wordmark}>oga</Text>
          <Animated.Text style={[styles.wordmark, { color: P.forestOnInk }, periodStyle]}>.</Animated.Text>
        </Animated.View>
        <View style={[styles.below, { top: markBottom, opacity: markBottom == null ? 0 : 1 }]}>
        <View style={{ marginTop: 18, overflow: 'hidden' }} onLayout={(e) => setTaglineW(e.nativeEvent.layout.width)}>
          <Text style={styles.tagline}>Your game, kept like a yardage book.</Text>
          {!reducedMotion && (
            <Animated.View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { backgroundColor: P.ink }, coverStyle]}
            />
          )}
        </View>
        <Animated.Text style={[styles.support, supportStyle]}>
          {/* iOS drops the Ko-fi mention — App Review 3.1.1 (no donation
              steering). Android keeps it. */}
          {Platform.OS === 'ios'
            ? 'Free and open source.'
            : 'Free and open source. Ko-fi keeps it that way.'}
        </Animated.Text>
        </View>
      </Pressable>
    </>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: P.ink,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  wordmark: {
    color: '#FBF8F1',
    // No fontStyle: 'italic' — FONT.serifItalic is an already-italic named face
    // (Fraunces-MediumItalic). On Android, layering an italic style on a face
    // whose name encodes the italic axis breaks resolution → system-font fallback.
    fontFamily: FONT.serifItalic,
    fontSize: 96,
    letterSpacing: -2,
    // No tight lineHeight — Fraunces italic's deep "g" descender gets clipped to
    // the line box on Android. Let the font's natural metrics size the box.
    includeFontPadding: true,
  },
  below: {
    position: 'absolute',
    left: 32,
    right: 32,
    alignItems: 'center',
  },
  tagline: {
    color: 'rgba(242,238,229,0.85)',
    fontFamily: FONT.serifItalic,
    fontSize: 18,
    textAlign: 'center',
  },
  support: {
    fontFamily: FONT.body,
    // 0.6 clears contrast on the ink; sentence case, no tracking: a line,
    // not a fine-print kicker.
    color: 'rgba(242,238,229,0.6)',
    fontSize: 12,
    marginTop: 28,
    textAlign: 'center',
  },
})

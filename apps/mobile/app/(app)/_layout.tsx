import { useEffect, useState } from 'react'
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { Tabs, Redirect, router, usePathname } from 'expo-router'
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { StatusBar } from 'expo-status-bar'
import { FONT_CAP, P } from '../../components/paper/tokens'
import { Key, KeyText } from '../../components/paper/Paper'
import { FONT } from '../../lib/typography'
import Svg, { Path } from 'react-native-svg'
import { pencilUnderline } from '@oga/core'
import { useMarkDraw } from '../../components/paper/PencilDraw'
import type { BottomTabBarButtonProps } from '@react-navigation/bottom-tabs'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { takeProfileGate } from '../../lib/profileGate'
import { useAuth } from '../../hooks/useAuth'
import { ErrorBoundary } from '../../components/errors/ErrorBoundary'
import { UnitsProvider } from '../../contexts/UnitsContext'
import { isNetworkFailure, logReadError, offlineKeys, readCache, writeCache } from '../../lib/offlineCache'
import { TYPE } from '../../lib/typography'
import { BackOnlineToast } from '../../components/round/BackOnline'
import { useActiveRoundOnRoute } from '../../hooks/useActiveRound'
import { haptic } from '../../lib/haptics'
import { useResumeBreath } from '../../components/home/ResumeRoundBanner'

const ICON_SIZE = 18
const TAB_LABEL = {
  // Epilogue by family (a bare fontWeight fell back to Roboto).
  fontFamily: FONT.body,
  fontSize: 11,
  // Lifts the label up off the bottom edge without moving the icon.
  marginBottom: 8,
}
// Transient profile fetch can hang on flaky networks. After this
// timeout we surface a retry button instead of an infinite spinner.
const PROFILE_FETCH_TIMEOUT_MS = 10_000

type ProfileState = 'loading' | 'complete' | 'incomplete' | 'error'

export default function AppLayout() {
  const { user, loading: authLoading, offline } = useAuth()
  const [profileState, setProfileState] = useState<ProfileState>('loading')
  const [retryNonce, setRetryNonce] = useState(0)
  // The monogram fades off the app once, as the gate opens onto it.
  const [cover, setCover] = useState(true)
  const insets = useSafeAreaInsets()
  // Drills and Learn are hidden tabs opened from Practice, so no tab is
  // focused there: keep Practice lit on them, as web does (#1754).
  const practiceLit = /^\/(drills|learn)(\/|$)/.test(usePathname())
  // Keyed on the id, not the user object: every TOKEN_REFRESHED hands
  // AuthContext a new object for the same user, and re-running this gate
  // swaps the Tabs for the spinner, unmounting the live round (#1132).
  const userId = user?.id

  useEffect(() => {
    if (authLoading) return
    if (!userId) return

    let active = true
    setProfileState('loading')

    // Offline (#993): a player who has passed this gate before on this device
    // gets through it without signal, so they can reach their live round.
    // Only a network failure or the timeout falls back — a real error still
    // shows the retry screen.
    const onboardedKey = offlineKeys.onboarded(userId)
    const fallBack = () => {
      readCache<string>(onboardedKey).then((flag) => {
        if (active) setProfileState(flag === '1' ? 'complete' : 'error')
      })
    }
    // Not a dependency: the flag clearing must not re-run this gate, which
    // would swap the Tabs (and a live round) for the spinner.
    if (offline) {
      fallBack()
      return () => {
        active = false
      }
    }
    const timeoutId = setTimeout(() => {
      if (active) fallBack()
    }, PROFILE_FETCH_TIMEOUT_MS)

    takeProfileGate(userId)
      .then(({ data, error, status }) => {
        if (!active) return
        clearTimeout(timeoutId)
        if (error) {
          logReadError('[(app)/_layout]', error, status)
          if (isNetworkFailure(error, status)) fallBack()
          else setProfileState('error')
          return
        }
        if (!data || !data.onboarding_completed) {
          setProfileState('incomplete')
        } else {
          setProfileState('complete')
          void writeCache(onboardedKey, '1')
        }
      })
    return () => {
      active = false
      clearTimeout(timeoutId)
    }
  }, [userId, authLoading, retryNonce])

  if (authLoading || profileState === 'loading') {
    // The splash's monogram at rest (ONB-11), on the native splash's ink, so
    // the hand-off from the splash is seamless and cold start never flashes
    // white. No spinner.
    return (
      <View style={{ flex: 1, backgroundColor: P.ink, alignItems: 'center', justifyContent: 'center' }}>
        <StatusBar style="light" animated />
        <Monogram />
      </View>
    )
  }
  if (!user) return <Redirect href="/(auth)/login" />
  if (profileState === 'error') {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: P.ink,
          alignItems: 'center',
          justifyContent: 'center',
          padding: 28,
        }}
      >
        <StatusBar style="light" animated />
        <Text
          maxFontSizeMultiplier={FONT_CAP}
          style={[TYPE.serif, {
            color: P.chrome,
            fontSize: 20,
            marginBottom: 10,
            textAlign: 'center',
          }]}
        >
          We couldn&apos;t load your profile.
        </Text>
        <Text
          maxFontSizeMultiplier={FONT_CAP}
          style={[TYPE.body, {
            color: 'rgba(242,238,229,0.65)',
            fontSize: 14,
            textAlign: 'center',
            marginBottom: 22,
          }]}
        >
          Check your signal, then try again.
        </Text>
        <Key
          tone="primary"
          accessibilityLabel="Try again"
          onPress={() => setRetryNonce((n) => n + 1)}
          faceStyle={{ minHeight: 48, paddingHorizontal: 22 }}
        >
          <KeyText tone="primary" bold size={15}>
            Try again
          </KeyText>
        </Key>
      </View>
    )
  }
  if (profileState === 'incomplete') return <Redirect href="/(auth)/onboarding" />

  return (
    <ErrorBoundary>
    <UnitsProvider>
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: '#FBF8F1',
          borderTopWidth: 1,
          borderTopColor: P.ink,
          paddingTop: 8,
          // Explicit height + inset so the label never clips. Auto-height
          // (omitting this) under-reserves space on the Galaxy S23's nav setup
          // and the label gets cut off at the bottom. The label is lifted off
          // the bottom by tabBarLabelStyle.marginBottom below — that moves the
          // TEXT independent of the icon (which stays put). Two knobs:
          // marginBottom = how high the label sits; height = clip headroom.
          height: 64 + insets.bottom,
          paddingBottom: insets.bottom + 6,
          elevation: 0,
          shadowOpacity: 0,
        },
        tabBarLabelStyle: TAB_LABEL,
        tabBarActiveTintColor: '#1F3D2C',
        tabBarInactiveTintColor: P.inkDim,
        tabBarLabel: ({ focused, children }) => <TabLabel on={focused} text={children} />,
        tabBarButton: (props) => <PencilTabButton {...props} />,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarAccessibilityLabel: tabName('Home', 1),
          tabBarIcon: ({ focused }) => <TabIcon name="home-outline" on={focused} />,
        }}
      />
      <Tabs.Screen
        name="rounds"
        options={{
          title: 'Rounds',
          tabBarAccessibilityLabel: tabName('Rounds', 2),
          tabBarIcon: ({ focused }) => <TabIcon name="format-list-bulleted" on={focused} />,
        }}
      />
      <Tabs.Screen
        name="play"
        options={{ title: 'Play', tabBarButton: (props) => <PlayTabButton {...props} /> }}
      />
      <Tabs.Screen
        name="insights"
        options={{
          title: 'Insights',
          tabBarAccessibilityLabel: tabName('Insights', 4),
          tabBarIcon: ({ focused }) => <TabIcon name="chart-line" on={focused} />,
        }}
      />
      <Tabs.Screen
        name="practice"
        options={{
          title: 'Practice',
          tabBarAccessibilityLabel: tabName('Practice', 5),
          tabBarIcon: ({ focused }) => <TabIcon name="golf-tee" on={focused || practiceLit} />,
          tabBarLabel: ({ focused, children }) => <TabLabel on={focused || practiceLit} text={children} />,
          ...(practiceLit && {
            tabBarButton: (props: BottomTabBarButtonProps) => <PencilTabButton {...props} aria-selected />,
          }),
        }}
      />
      {/* Opened from Home's header icon (#1535); Stats and Shot patterns
          now live under Insights and redirect there. */}
      <Tabs.Screen name="profile" options={{ href: null }} />
      <Tabs.Screen name="stats" options={{ href: null }} />
      <Tabs.Screen name="patterns" options={{ href: null }} />
      {/* Learn is a nested stack (learn/_layout.tsx owns index + [article]),
          so it collapses to a single hidden tab route. This is what makes
          "← Back" from an article pop to the list instead of the Home tab. */}
      <Tabs.Screen name="learn" options={{ href: null }} />
      {/* Drill library is pushed from the Practice tab, not its own tab. */}
      <Tabs.Screen name="drills" options={{ href: null }} />
      <Tabs.Screen name="bag" options={{ href: null }} />
      <Tabs.Screen name="round/new" options={{ href: null }} />
      {/* Live round is full-bleed — hide the tab bar entirely while it's
          focused (not just the tab button) to reclaim the bottom strip. */}
      <Tabs.Screen
        name="round/[id]/index"
        options={{ href: null, tabBarStyle: { display: 'none' } }}
      />
    </Tabs>
    <BackOnlineToast />
    {cover && <MonogramCover onDone={() => setCover(false)} />}
    </UnitsProvider>
    </ErrorBoundary>
  )
}

// The cross-fade label (a function tabBarLabel) leaves the tab with no name:
// bottom-tabs names a tab only from a string label, so iOS fell back to reading
// the icon glyph and both label copies. Name it as bottom-tabs did, counting
// the 5 tabs on the bar.
function tabName(title: string, n: number) {
  return Platform.OS === 'ios' ? `${title}, tab, ${n} of 5` : title
}

// The splash's 'oga.' at rest: cream, the period in forest lifted for the ink.
// Built like the splash's mark (two Texts in a baseline row, not one Text with
// a nested '.') so the two lay out to the same pixels at the hand-off.
function Monogram() {
  const mark = { fontFamily: FONT.serifItalic, fontSize: 96, letterSpacing: -2, color: P.raised }
  return (
    <View accessible accessibilityLabel="OGA" style={{ flexDirection: 'row', alignItems: 'baseline' }}>
      <Text style={mark}>oga</Text>
      <Text style={[mark, { color: P.forestOnInk }]}>.</Text>
    </View>
  )
}

// The loading monogram over the app as the gate opens, crossfading to the
// paper underneath (200 ms). Reduce motion: an instant swap.
function MonogramCover({ onDone }: { onDone: () => void }) {
  const reduceMotion = useReducedMotion()
  const opacity = useSharedValue(1)
  useEffect(() => {
    if (reduceMotion) return onDone()
    opacity.value = withTiming(0, { duration: 200 })
    const t = setTimeout(onDone, 200)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, [])
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }))
  if (reduceMotion) return null
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: P.ink, alignItems: 'center', justifyContent: 'center' }, style]}
    >
      <Monogram />
    </Animated.View>
  )
}

// Tab button with a pencil underline under the active tab — the same hand as
// the scorecard's golf marks and ticks. Becoming active, the underline is drawn
// left to right (220 ms); leaving, it fades (120 ms). Switching to another tab
// ticks; a re-tap is silent (#1622). Reduce Motion: the underline is whole at
// once and gone at once; the tick stays.
function PencilTabButton(props: BottomTabBarButtonProps) {
  // ref is a legacy union the RN Pressable type rejects; the tab bar doesn't need it.
  const { children, style, ref: _ref, onPress, ...rest } = props
  const active = !!props['aria-selected']
  const reduce = useReducedMotion()
  const d = useMarkDraw(UNDERLINE_MARKS, { play: active, duration: 220, ease: easeOutQuad })
  const shown = useSharedValue(active ? 1 : 0)
  useEffect(() => {
    shown.value = active || reduce ? (active ? 1 : 0) : withTiming(0, { duration: 120 })
  }, [active, reduce, shown])
  const fade = useAnimatedStyle(() => ({ opacity: shown.value }))
  return (
    <Pressable
      {...rest}
      onPress={(e) => {
        if (!active) haptic('tick')
        onPress?.(e)
      }}
      style={[style, { alignItems: 'center', justifyContent: 'center' }]}
    >
      {children}
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', bottom: 2 }, fade]}>
        <Svg width={34} height={8} viewBox="-17 -4 34 8">
          {d ? <Path d={d} fill={P.graphite} opacity={0.9} /> : null}
        </Svg>
      </Animated.View>
    </Pressable>
  )
}
const UNDERLINE_MARKS = [{ m: pencilUnderline(), at: 0 }]
const easeOutQuad = (p: number) => 1 - (1 - p) * (1 - p)

// A tab's icon and label cross-fade between ink-dim and forest (150 ms) as it
// becomes active; Reduce Motion swaps at once.
function useTint(on: boolean) {
  const reduce = useReducedMotion()
  const lit = useSharedValue(on ? 1 : 0)
  useEffect(() => {
    lit.value = reduce ? (on ? 1 : 0) : withTiming(on ? 1 : 0, { duration: 150 })
  }, [on, reduce, lit])
  const top = useAnimatedStyle(() => ({ opacity: lit.value }))
  const base = useAnimatedStyle(() => ({ opacity: 1 - lit.value }))
  return { top, base }
}

function TabIcon({ name, on }: { name: keyof typeof MaterialCommunityIcons.glyphMap; on: boolean }) {
  const { top, base } = useTint(on)
  return (
    <View>
      <Animated.View style={base}>
        <MaterialCommunityIcons name={name} color={P.inkDim} size={ICON_SIZE} />
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, top]}>
        <MaterialCommunityIcons name={name} color={P.forest} size={ICON_SIZE} />
      </Animated.View>
    </View>
  )
}

function TabLabel({ on, text }: { on: boolean; text: string }) {
  const { top, base } = useTint(on)
  return (
    <View>
      <Animated.Text style={[TAB_LABEL, { color: P.inkDim, textAlign: 'center' }, base]}>{text}</Animated.Text>
      <Animated.Text style={[TAB_LABEL, { color: P.forest, textAlign: 'center', position: 'absolute', left: 0, right: 0 }, top]}>
        {text}
      </Animated.Text>
    </View>
  )
}

// Play (#1535): the middle tab, level with the others, on a soft pressed-in
// well (the paper system's latched key) so it reads as the main action without
// standing out of the bar. Starts a live round, or resumes the open one (amber,
// label Resume, the well's rim breathing like Home's resume banner). It never
// shows a screen, so it never reads as selected. Press: the well deepens and
// the icon sinks 1 dp. Reduce motion: no sink and a still rim.
// Bar coordinates: y = 0 is the bar's top rule (the tab's content starts 8 dp
// below it, the bar's paddingTop); the icon and label sit on the other tabs' lines.
const PLAY_ICON_Y = 12.3
const PLAY_LABEL_Y = 35.8
function PlayTabButton(props: BottomTabBarButtonProps) {
  const { style } = props
  const active = useActiveRoundOnRoute()
  const reduceMotion = useReducedMotion()
  const press = useSharedValue(0)
  // The same breath as Home's resume banner, so the two stay in phase (#1621).
  const rimStyle = useResumeBreath(!!active)

  const tone = active ? P.warn : P.forest
  const deepStyle = useAnimatedStyle(() => ({ opacity: press.value }))
  const sinkStyle = useAnimatedStyle(() => (reduceMotion ? {} : { transform: [{ translateY: press.value }] }))

  const onPress = () =>
    active
      ? router.push({
          pathname: '/(app)/round/[id]',
          params: { id: active.id, hole: String(active.currentHole), mode: 'live' },
        })
      : router.push('/(app)/round/new?mode=live')

  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => {
        haptic('press')
        press.value = withTiming(1, { duration: 90 })
      }}
      onPressOut={() => {
        press.value = withTiming(0, { duration: 180 })
      }}
      accessibilityRole="button"
      accessibilityLabel={
        active ? `Resume round at ${active.courseName}, hole ${active.currentHole}` : 'Play a round'
      }
      style={style}
    >
      <View pointerEvents="none" style={{ position: 'absolute', top: -8, left: 0, right: 0, height: 64, alignItems: 'center' }}>
        {/* The well: a tint of the tab's colour with a fine rim; deepens while pressed. */}
        <View style={{ position: 'absolute', top: 4, width: 66, height: 50, borderRadius: 6, overflow: 'hidden', backgroundColor: active ? 'rgba(166,106,31,0.10)' : 'rgba(31,61,44,0.08)' }}>
          <Animated.View style={[{ flex: 1, backgroundColor: active ? 'rgba(166,106,31,0.10)' : 'rgba(31,61,44,0.08)' }, deepStyle]} />
        </View>
        <Animated.View
          style={[
            { position: 'absolute', top: 4, width: 66, height: 50, borderRadius: 6, borderWidth: 1, borderColor: active ? 'rgba(166,106,31,0.45)' : 'rgba(31,61,44,0.22)' },
            rimStyle,
          ]}
        />
        <Animated.View style={[{ position: 'absolute', top: PLAY_ICON_Y, alignItems: 'center' }, sinkStyle]}>
          <MaterialCommunityIcons name={active ? 'play' : 'golf'} color={tone} size={ICON_SIZE} />
        </Animated.View>
        <Animated.View style={[{ position: 'absolute', top: PLAY_LABEL_Y }, sinkStyle]}>
          <Text style={{ fontFamily: FONT.body, fontSize: 11, color: tone }}>{active ? 'Resume' : 'Play'}</Text>
        </Animated.View>
      </View>
    </Pressable>
  )
}

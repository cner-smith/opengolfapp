import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { Tabs, Redirect, router } from 'expo-router'
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { StatusBar } from 'expo-status-bar'
import { P } from '../../components/paper/tokens'
import { FONT } from '../../lib/typography'
import Svg, { Path } from 'react-native-svg'
import { marksPath, pencilUnderline } from '@oga/core'
import type { BottomTabBarButtonProps } from '@react-navigation/bottom-tabs'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { ErrorBoundary } from '../../components/errors/ErrorBoundary'
import { UnitsProvider } from '../../contexts/UnitsContext'
import { isNetworkFailure, logReadError, offlineKeys, readCache, writeCache } from '../../lib/offlineCache'
import { TYPE } from '../../lib/typography'
import { BackOnlineToast } from '../../components/round/BackOnline'
import { useActiveRoundOnRoute } from '../../hooks/useActiveRound'
import { haptic } from '../../lib/haptics'

const ICON_SIZE = 18
// Transient profile fetch can hang on flaky networks. After this
// timeout we surface a retry button instead of an infinite spinner.
const PROFILE_FETCH_TIMEOUT_MS = 10_000

type ProfileState = 'loading' | 'complete' | 'incomplete' | 'error'

export default function AppLayout() {
  const { user, loading: authLoading, offline } = useAuth()
  const [profileState, setProfileState] = useState<ProfileState>('loading')
  const [retryNonce, setRetryNonce] = useState(0)
  const insets = useSafeAreaInsets()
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

    supabase
      .from('profiles')
      .select('onboarding_completed')
      .eq('id', userId)
      .maybeSingle()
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
    // Match the native splash screen's dark background so the cold-start
    // transition into the React tree doesn't flash a white frame.
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: '#1C211C',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <StatusBar style="light" animated />
        <ActivityIndicator color="#E8E4DC" />
      </View>
    )
  }
  if (!user) return <Redirect href="/(auth)/login" />
  if (profileState === 'error') {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: '#1C211C',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 28,
        }}
      >
        <StatusBar style="light" animated />
        <Text
          style={[TYPE.serif, {
            color: '#F2EEE5',
            fontSize: 20,
            marginBottom: 10,
            textAlign: 'center',
          }]}
        >
          Something went wrong loading your profile.
        </Text>
        <Text
          style={[TYPE.body, {
            color: 'rgba(242,238,229,0.65)',
            fontSize: 14,
            textAlign: 'center',
            marginBottom: 22,
          }]}
        >
          Check your connection, then try again.
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Try again"
          onPress={() => setRetryNonce((n) => n + 1)}
          style={{
            backgroundColor: '#1F3D2C',
            borderRadius: 2,
            paddingVertical: 14,
            paddingHorizontal: 22,
          }}
        >
          <Text
            style={[TYPE.bodyBold, {
              color: '#F2EEE5',
              fontSize: 14,
              fontWeight: '600',
              letterSpacing: 0.3,
            }]}
          >
            Try again
          </Text>
        </Pressable>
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
        tabBarLabelStyle: {
          // Epilogue by family (a bare fontWeight fell back to Roboto).
          fontFamily: FONT.body,
          fontSize: 11,
          // Lifts the label up off the bottom edge without moving the icon.
          marginBottom: 8,
        },
        tabBarActiveTintColor: '#1F3D2C',
        tabBarInactiveTintColor: P.inkDim,
        tabBarButton: (props) => <PencilTabButton {...props} />,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ color }) => (
            <MaterialCommunityIcons name="home-outline" color={color} size={ICON_SIZE} />
          ),
        }}
      />
      <Tabs.Screen
        name="rounds"
        options={{
          title: 'Rounds',
          tabBarIcon: ({ color }) => (
            <MaterialCommunityIcons name="format-list-bulleted" color={color} size={ICON_SIZE} />
          ),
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
          tabBarIcon: ({ color }) => (
            <MaterialCommunityIcons name="chart-line" color={color} size={ICON_SIZE} />
          ),
        }}
      />
      <Tabs.Screen
        name="practice"
        options={{
          title: 'Practice',
          tabBarIcon: ({ color }) => (
            <MaterialCommunityIcons name="golf-tee" color={color} size={ICON_SIZE} />
          ),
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
    </UnitsProvider>
    </ErrorBoundary>
  )
}

// Tab button with a pencil underline under the active tab — the same hand as
// the scorecard's golf marks and ticks.
function PencilTabButton(props: BottomTabBarButtonProps) {
  // ref is a legacy union the RN Pressable type rejects; the tab bar doesn't need it.
  const { children, style, ref: _ref, ...rest } = props
  const active = props['aria-selected']
  return (
    <Pressable {...rest} style={[style, { alignItems: 'center', justifyContent: 'center' }]}>
      {children}
      {active && (
        <View pointerEvents="none" style={{ position: 'absolute', bottom: 2 }}>
          <Svg width={34} height={8} viewBox="-17 -4 34 8">
            <Path d={UNDERLINE} fill={P.graphite} opacity={0.9} />
          </Svg>
        </View>
      )}
    </Pressable>
  )
}
const UNDERLINE = marksPath([{ m: pencilUnderline(), at: 0 }], 1e9)

// The raised centre button (#1535): starts a live round, or resumes the open
// one (label Resume). It never shows a screen, so it never reads as selected.
// Press: the disc springs down onto its ink ledge (a paper key, no shadow).
// Resume: the amber edge breathes like Home's resume banner. Reduce motion
// keeps the press as a dim and the edge still.
const DISC = 56
const LEDGE = 3
// The disc and its ledge sit up half a ledge so the cream collar shows evenly above and below.
const LIFT = LEDGE / 2
function PlayTabButton(props: BottomTabBarButtonProps) {
  const { style } = props
  const active = useActiveRoundOnRoute()
  const reduceMotion = useReducedMotion()
  const press = useSharedValue(0)
  const breath = useSharedValue(1)

  useEffect(() => {
    if (!active || reduceMotion) {
      breath.value = 1
      return
    }
    breath.value = withRepeat(
      withSequence(withTiming(0.4, { duration: 1500 }), withTiming(1, { duration: 1500 })),
      -1,
      false,
    )
    return () => cancelAnimation(breath)
  }, [active, reduceMotion, breath])

  const discStyle = useAnimatedStyle(() =>
    reduceMotion
      ? { opacity: 1 - press.value * 0.2 }
      : { transform: [{ translateY: press.value * (LEDGE - 1) }, { scale: 1 - press.value * 0.05 }] },
  )
  const edgeStyle = useAnimatedStyle(() => ({ opacity: breath.value }))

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
        press.value = withSpring(1, { damping: 18, stiffness: 420 })
      }}
      onPressOut={() => {
        press.value = withSpring(0, { damping: 12, stiffness: 300 })
      }}
      accessibilityRole="button"
      accessibilityLabel={
        active ? `Resume round at ${active.courseName}, hole ${active.currentHole}` : 'Play a round'
      }
      style={[style, { alignItems: 'center' }]}
    >
      <View style={{ marginTop: -38, width: DISC + 8, height: DISC + 8 + LEDGE }}>
        {/* Cream collar that cuts the disc out of the bar's top rule. */}
        <View
          style={{
            position: 'absolute',
            width: DISC + 8,
            height: DISC + 8,
            borderRadius: (DISC + 8) / 2,
            backgroundColor: '#FBF8F1',
            borderWidth: 1,
            borderColor: P.ink,
          }}
        />
        <View
          style={{
            position: 'absolute',
            left: 4,
            top: 4 + LEDGE - LIFT,
            width: DISC,
            height: DISC,
            borderRadius: DISC / 2,
            backgroundColor: P.forestEdge,
          }}
        />
        <Animated.View
          style={[
            {
              position: 'absolute',
              left: 4,
              top: 4 - LIFT,
              width: DISC,
              height: DISC,
              borderRadius: DISC / 2,
              backgroundColor: P.forest,
              alignItems: 'center',
              justifyContent: 'center',
            },
            discStyle,
          ]}
        >
          {active && (
            <Animated.View
              pointerEvents="none"
              style={[
                {
                  position: 'absolute',
                  top: -1,
                  left: -1,
                  right: -1,
                  bottom: -1,
                  borderRadius: DISC / 2 + 1,
                  borderWidth: 3,
                  borderColor: P.warn,
                },
                edgeStyle,
              ]}
            />
          )}
          <MaterialCommunityIcons name={active ? 'play' : 'golf'} color="#F2EEE5" size={26} />
        </Animated.View>
      </View>
      <Text
        style={{
          fontFamily: FONT.body,
          fontSize: 11,
          color: active ? P.warn : P.forest,
          marginTop: -6,
        }}
      >
        {active ? 'Resume' : 'Play'}
      </Text>
    </Pressable>
  )
}

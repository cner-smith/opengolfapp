import { useEffect, useState } from 'react'
import { Linking, Pressable, Text, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import AsyncStorage from '@react-native-async-storage/async-storage'
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { AppBar } from '../../components/ui/AppBar'
import { HelpButton } from '../../components/help/HelpButton'
import { PaperSurface, Rocker } from '../../components/paper/Paper'
import { StatsBody } from '../../components/insights/StatsBody'
import { PatternsBody } from '../../components/insights/PatternsBody'
import { WEB_URL } from '../../lib/webLinks'
import { TYPE } from '../../lib/typography'

// Stats and Shot patterns behind one tab (#1535): one "Insights" header with
// a Scoring | Patterns switch; each side keeps its own controls. Deep link:
// /(app)/insights?view=patterns. With no link, the side this device last
// showed (a display preference, like the aim tilt), else Scoring.
type InsightsView = 'scoring' | 'patterns'
const VIEW_KEY = 'oga.insights-view-v1'
const N_OPTIONS = [5, 10, 20] as const
const SLIDE_PX = 14
const BAND = '#1C211C'

function asView(v: unknown): InsightsView | null {
  return v === 'scoring' || v === 'patterns' ? v : null
}

export default function Insights() {
  const { view: linked } = useLocalSearchParams<{ view?: string }>()
  const [view, setView] = useState<InsightsView | null>(() => asView(linked))
  const [n, setN] = useState<number>(10)
  // A side mounts the first time it's shown, then stays (keeps its club,
  // filters and scroll) so switching back is instant.
  const [seen, setSeen] = useState<Record<InsightsView, boolean>>({ scoring: false, patterns: false })
  // Only a switch animates; the side the screen opens on just appears.
  const [switched, setSwitched] = useState(false)

  // No link: the remembered side. A tab screen stays mounted, so a later
  // deep link arrives as a param change; it's applied, then cleared so the
  // same link can apply again after the player switches.
  useEffect(() => {
    const v = asView(linked)
    if (v) {
      setView(v)
      router.setParams({ view: undefined })
      return
    }
    if (view) return
    let active = true
    AsyncStorage.getItem(VIEW_KEY)
      .catch(() => null)
      .then((stored) => {
        if (active) setView((cur) => cur ?? asView(stored) ?? 'scoring')
      })
    return () => {
      active = false
    }
    // Runs per link, not per switch: `view` only guards the first load, and a
    // switch must not re-read the stored side over the player's pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked])

  useEffect(() => {
    if (!view) return
    setSeen((s) => (s[view] ? s : { ...s, [view]: true }))
    AsyncStorage.setItem(VIEW_KEY, view).catch(() => {})
  }, [view])

  return (
    <PaperSurface style={{ flex: 1 }}>
      <AppBar title="Insights" right={<StatsHeaderControls n={n} onN={setN} shown={view !== 'patterns'} />} />
      <View style={{ backgroundColor: BAND, paddingHorizontal: 18, paddingBottom: 12 }}>
        <Rocker
          options={[
            { value: 'scoring', label: 'Scoring' },
            { value: 'patterns', label: 'Patterns' },
          ]}
          value={view}
          onChange={(v) => {
            if (!v) return
            setSwitched(true)
            setView(v)
          }}
          height={36}
          fontSize={13}
        />
      </View>
      <View style={{ flex: 1 }}>
        {seen.scoring && (
          <Pane on={view === 'scoring'} animate={switched} from={-SLIDE_PX}>
            <StatsBody n={n} />
          </Pane>
        )}
        {seen.patterns && (
          <Pane on={view === 'patterns'} animate={switched} from={SLIDE_PX}>
            <PatternsBody />
          </Pane>
        )}
      </View>
    </PaperSurface>
  )
}

// One side of the switch. The shown side fades in and slides from the side
// its switch half sits on (Scoring from the left, Patterns from the right);
// reduce motion keeps the fade, drops the slide. The hidden side is
// display:none, so it keeps its state but takes no touches or reader focus.
// Shared values, not `entering` (broken on Android, see Entrance).
function Pane({
  on,
  animate,
  from,
  children,
}: {
  on: boolean
  animate: boolean
  from: number
  children: React.ReactNode
}) {
  const reduceMotion = useReducedMotion()
  const opacity = useSharedValue(on && animate ? 0 : 1)
  const x = useSharedValue(0)

  useEffect(() => {
    if (!on || !animate) return
    opacity.value = 0
    x.value = reduceMotion ? 0 : from
    opacity.value = withTiming(1, { duration: 220, easing: Easing.out(Easing.cubic) })
    x.value = withTiming(0, { duration: 260, easing: Easing.out(Easing.cubic) })
    // Not on `animate`: the first switch must not replay the side being left.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, from, reduceMotion, opacity, x])

  const style = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateX: x.value }],
  }))

  return (
    <Animated.View collapsable={false} style={[{ flex: 1, display: on ? 'flex' : 'none' }, style]}>
      {children}
    </Animated.View>
  )
}

// The Scoring side's header controls: help, the web dashboard link and the
// rounds window. On Patterns they fade out but keep their room, so the
// switch below doesn't jump when the side changes.
function StatsHeaderControls({ n, onN, shown }: { n: number; onN: (n: number) => void; shown: boolean }) {
  const opacity = useSharedValue(shown ? 1 : 0)
  useEffect(() => {
    opacity.value = withTiming(shown ? 1 : 0, { duration: 180 })
  }, [shown, opacity])
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }))

  return (
    <Animated.View
      style={[{ alignItems: 'flex-end', gap: 10 }, style]}
      pointerEvents={shown ? 'auto' : 'none'}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
    >
      {/* "?" sits inline with the web link so the header keeps its
          two-row height (QA 2026-08 — a third stacked row grew the bar). */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <HelpButton topicId="stats" />
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Open the full dashboard on the web at oga.golf"
          onPress={() => Linking.openURL(WEB_URL)}
          hitSlop={8}
        >
          <Text
            numberOfLines={1}
            style={[TYPE.body, { color: 'rgba(242,238,229,0.4)', fontSize: 11, lineHeight: 16 }]}
          >
            Full dashboard → oga.golf ↗
          </Text>
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', borderWidth: 1, borderColor: 'rgba(242,238,229,0.25)' }}>
        {N_OPTIONS.map((opt, i) => {
          const active = n === opt
          return (
            <Pressable
              key={opt}
              onPress={() => onN(opt)}
              accessibilityRole="button"
              accessibilityLabel={`Last ${opt} rounds`}
              accessibilityState={{ selected: active }}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 5,
                backgroundColor: active ? '#1F3D2C' : 'transparent',
                borderLeftWidth: i === 0 ? 0 : 1,
                borderColor: 'rgba(242,238,229,0.25)',
              }}
            >
              <Text
                style={[TYPE.bodyBold, {
                  color: active ? '#F2EEE5' : 'rgba(242,238,229,0.6)',
                  fontSize: 11,
                  fontWeight: '600',
                  letterSpacing: 0.3,
                }]}
              >
                L{opt}
              </Text>
            </Pressable>
          )
        })}
      </View>
    </Animated.View>
  )
}

import { useEffect, useState } from 'react'
import { View } from 'react-native'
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

// Stats and Shot patterns behind one tab (#1535): one "Insights" header with
// a Scoring | Patterns switch; each side keeps its own controls in its body. Deep link:
// /(app)/insights?view=patterns. With no link, the side this device last
// showed (a display preference, like the aim tilt), else Scoring.
type InsightsView = 'scoring' | 'patterns'
const VIEW_KEY = 'oga.insights-view-v1'
const SLIDE_PX = 14
const BAND = '#1C211C'

function asView(v: unknown): InsightsView | null {
  return v === 'scoring' || v === 'patterns' ? v : null
}

export default function Insights() {
  const { view: linked } = useLocalSearchParams<{ view?: string }>()
  const [view, setView] = useState<InsightsView | null>(() => asView(linked))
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
      {/* The same header on both sides, nothing to fade (#1640): the rounds
          window lives in the Scoring body, as on the web phone layout. */}
      <AppBar title="Insights" right={<HelpButton topicId={view === 'patterns' ? 'patterns' : 'stats'} from="insights" />} />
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
          onDark
        />
      </View>
      <View style={{ flex: 1 }}>
        {seen.scoring && (
          <Pane on={view === 'scoring'} animate={switched} from={-SLIDE_PX}>
            <StatsBody />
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

import { useEffect } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import Animated, {
  cancelAnimation,
  Easing,
  makeMutable,
  useAnimatedStyle,
  useReducedMotion,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import type { ActiveRound } from '../../hooks/useActiveRound'
import { TYPE } from '../../lib/typography'
import { Key, KeyText } from '../paper/Paper'
import { PaperTile } from '../paper/Section'
import { FONT_CAP, P } from '../paper/tokens'

// One breath for every resume mark (#1621): Home's ▶ and the tab bar's Resume
// rim read the same value, so the two amber marks rise and fall together
// rather than drifting out of phase. 1.5 s out, 1.5 s back; it runs while
// anything uses it and stops with the last. Reduce Motion: still.
const breath = makeMutable(1)
let breathing = 0

export function useResumeBreath(on: boolean) {
  const reduce = useReducedMotion()
  const run = on && !reduce
  useEffect(() => {
    if (!run) return
    if (breathing++ === 0) {
      const ease = Easing.inOut(Easing.sin)
      breath.value = withRepeat(
        withSequence(withTiming(0.35, { duration: 1500, easing: ease }), withTiming(1, { duration: 1500, easing: ease })),
        -1,
        false,
      )
    }
    return () => {
      if (--breathing === 0) {
        cancelAnimation(breath)
        breath.value = 1
      }
    }
  }, [run])
  return useAnimatedStyle(() => ({ opacity: run ? breath.value : 1 }))
}

export function ResumeRoundBanner({ round }: { round: ActiveRound }) {
  const router = useRouter()
  const breathStyle = useResumeBreath(true)
  const resume = () =>
    router.push({
      pathname: '/(app)/round/[id]',
      params: {
        id: round.id,
        hole: String(round.currentHole),
        mode: 'live',
      },
    })
  const played = round.holesPlayed != null ? ` · ${round.holesPlayed} played` : ''

  // The whole card resumes too; the Key carries the accessible label. An amber
  // top rule marks the live round, and the ▶ is its one breathing mark.
  return (
    <Pressable accessible={false} onPress={resume} style={{ marginBottom: 14 }}>
      <PaperTile
        innerStyle={{
          paddingVertical: 12,
          paddingLeft: 18,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          borderTopWidth: 1.5,
          borderTopColor: P.warn,
        }}
      >
        <View style={{ flex: 1 }}>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.warn, fontSize: 12, marginBottom: 2 }]}>
            Active round
          </Text>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 17, lineHeight: 22 }]}>
            {round.courseName}, hole {round.currentHole}
            {played}
          </Text>
        </View>
        <Key
          accessibilityLabel={`Resume active round at ${round.courseName}, hole ${round.currentHole}`}
          onPress={resume}
          faceStyle={{ minHeight: 40, paddingHorizontal: 14 }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Animated.Text maxFontSizeMultiplier={FONT_CAP} style={[{ color: P.warn, fontSize: 11 }, breathStyle]}>
              {'\u25B6\uFE0E'}
            </Animated.Text>
            <KeyText bold>Resume</KeyText>
          </View>
        </Key>
      </PaperTile>
    </Pressable>
  )
}

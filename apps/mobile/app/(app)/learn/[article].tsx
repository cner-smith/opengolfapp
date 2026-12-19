import { useCallback } from 'react'
import { BackHandler, Text, View } from 'react-native'
import Animated, { useAnimatedScrollHandler, useReducedMotion, useSharedValue } from 'react-native-reanimated'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { findLearnArticle, learnNeighbours, readingTimeMinutes, type LearnArticle } from '@oga/core'
import { AppBar } from '../../../components/ui/AppBar'
import { ArticleTop, BODY, C, KICKER, NudgeArrow, TITLE, usePressNudge } from '../../../components/learn/primitives'
import { PressableTouch } from '../../../components/ui/PressableTouch'
import { MOBILE_ARTICLES } from '../../../components/learn/articles'
import { PaperSurface } from '../../../components/paper/Paper'
import { PaperTile } from '../../../components/paper/Section'
import { FONT_CAP, P } from '../../../components/paper/tokens'
import { FONT, TYPE } from '../../../lib/typography'

// How far the title's last stretch of travel runs under the bar while the bar
// takes it over.
const TITLE_FADE = 24

export default function ArticleScreen() {
  const router = useRouter()
  const reduce = useReducedMotion()
  const { article: slug, from } = useLocalSearchParams<{ article: string; from?: string }>()
  const found = slug ? findLearnArticle(slug) : null
  // From Insights' "?", Android Back goes back there too, not to Home.
  useFocusEffect(useCallback(() => {
    if (from !== 'insights') return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      router.navigate('/(app)/insights')
      return true
    })
    return () => sub.remove()
  }, [from, router]))

  // The bar reads 'Learn' until the article's title scrolls up under it, then
  // the title crossfades in over its last 24 dp; Reduce Motion swaps at the line.
  const titleBottom = useSharedValue(Number.POSITIVE_INFINITY)
  const titleShown = useSharedValue(0)
  const articleY = useSharedValue(0)
  const progress = useSharedValue(0)
  const onScroll = useAnimatedScrollHandler((e) => {
    const room = e.contentSize.height - e.layoutMeasurement.height
    progress.value = room > 0 ? e.contentOffset.y / room : 1
    const past = e.contentOffset.y - (articleY.value + titleBottom.value - TITLE_FADE)
    titleShown.value = reduce ? (past >= TITLE_FADE ? 1 : 0) : Math.min(1, Math.max(0, past / TITLE_FADE))
  })

  return (
    <PaperSurface style={{ flex: 1 }}>
      <AppBar
        title="Learn"
        scrolledTitle={found ? { text: found.article.title, shown: titleShown } : undefined}
        progress={found ? progress : undefined}
        // To the list, popping to it when it's below (#1773). An article
        // opened straight from Home or Practice is alone in the Learn stack,
        // and router.back() would leave the tab for Home. Insights' "?" Learn
        // more goes back to Insights.
        back={
          from === 'insights'
            ? { label: 'Insights', onPress: () => router.navigate('/(app)/insights') }
            : { label: 'Learn', onPress: () => router.dismissTo({ pathname: '/(app)/learn', params: { from } }) }
        }
      />
      <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ padding: 18, paddingBottom: 64 }}>
        {!found ? (
          <NotFound />
        ) : found.article.status === 'soon' ? (
          <StubBody title={found.article.title} />
        ) : (
          <>
            {found.article.status === 'draft' && <DraftBanner />}
            <View onLayout={(e) => (articleY.value = e.nativeEvent.layout.y)}>
              <ArticleTop.Provider value={{ section: found.section.title, onTitleBottom: (y) => (titleBottom.value = y) }}>
                <LiveArticle id={found.article.id} />
              </ArticleTop.Provider>
            </View>
            <NeighbourNav
              id={found.article.id}
              // In place, so Back still goes to Learn rather than through every guide read.
              onOpen={(a) => router.replace({ pathname: '/(app)/learn/[article]', params: { article: a.id, from } })}
              onBackToPlan={from === 'practice' ? () => router.navigate('/(app)/practice') : undefined}
            />
          </>
        )}
      </Animated.ScrollView>
    </PaperSurface>
  )
}

// The article's end leads on, as the web's does: the previous guide in a
// small row, the next in a full one, both in reading order through the whole
// book; and back to the plan when a plan's Read: link opened it.
function NeighbourNav({
  id,
  onOpen,
  onBackToPlan,
}: {
  id: string
  onOpen: (article: LearnArticle) => void
  onBackToPlan?: () => void
}) {
  const { prev, next } = learnNeighbours(id)
  if (!prev && !next && !onBackToPlan) return null
  return (
    <View style={{ borderTopWidth: 1, borderColor: P.ink, marginTop: 28, paddingTop: 4 }}>
      {onBackToPlan ? (
        <PressableTouch accessibilityRole="link" onPress={onBackToPlan} style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 14 }]}>
            ← Back to your plan
          </Text>
        </PressableTouch>
      ) : null}
      {prev ? <NeighbourRow label="Previous" article={prev} small onPress={() => onOpen(prev)} /> : null}
      {next ? <NeighbourRow label="Next" article={next} onPress={() => onOpen(next)} /> : null}
    </View>
  )
}

function NeighbourRow({
  label,
  article,
  small,
  onPress,
}: {
  label: string
  article: LearnArticle
  small?: boolean
  onPress: () => void
}) {
  const nudge = usePressNudge()
  const minutes = readingTimeMinutes(article)
  return (
    <PressableTouch
      accessibilityRole="link"
      accessibilityLabel={`${label}: ${article.title}`}
      onPress={onPress}
      {...nudge.handlers}
      style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12, paddingVertical: small ? 10 : 14, borderTopWidth: small ? 0 : 1, borderColor: P.line }}
    >
      <View style={{ flex: 1 }}>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginBottom: 3 }]}>
          {label}
        </Text>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: small ? 16 : 19, lineHeight: small ? 21 : 25 }, nudge.underline]}>
          {article.title}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
        {minutes != null ? (
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12 }]}>
            {minutes} min
          </Text>
        ) : null}
        <NudgeArrow style={nudge.arrow} />
      </View>
    </PressableTouch>
  )
}

/** Render the per-article component registered for this catalog id. */
function LiveArticle({ id }: { id: string }) {
  const Article = MOBILE_ARTICLES[id]
  if (Article) return <Article />
  return <StubBody title="Article" />
}

function NotFound() {
  return (
    <View>
      <Text maxFontSizeMultiplier={FONT_CAP} style={TITLE}>Article not found.</Text>
      <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...BODY, color: P.inkDim, fontFamily: FONT.bodyItalic }}>
        That guide does not exist yet.
      </Text>
    </View>
  )
}

function DraftBanner() {
  return (
    <PaperTile style={{ marginBottom: 20 }} innerStyle={{ borderLeftWidth: 4, borderLeftColor: P.warn }}>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.warn, fontSize: 16, lineHeight: 22, marginBottom: 6 }]}>
        Work in progress
      </Text>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 13, lineHeight: 19 }]}>
        This guide is being reviewed for accuracy. Treat specific technique
        advice as provisional until the notice is removed.
      </Text>
    </PaperTile>
  )
}

function StubBody({ title }: { title: string }) {
  return (
    <View>
      <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...KICKER, marginBottom: 10 }}>Coming soon</Text>
      <Text maxFontSizeMultiplier={FONT_CAP} style={TITLE}>{title}</Text>
      <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...BODY, color: C.mute, fontFamily: FONT.bodyItalic }}>
        This guide is being written. Check back soon.
      </Text>
    </View>
  )
}

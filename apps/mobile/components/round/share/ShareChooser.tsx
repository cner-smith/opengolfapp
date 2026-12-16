import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { Alert, Modal, PixelRatio, Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { captureRef } from 'react-native-view-shot'
import * as Sharing from 'expo-sharing'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler'
import Animated, {
  Easing,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  type SharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated'
import { haptic } from '../../../lib/haptics'
import type { ShareCardModel } from '@oga/core'
import { TYPE } from '../../../lib/typography'
import { Key, KeyText, PaperSurface, Rocker } from '../../paper/Paper'
import { Icon } from '../../paper/icons'
import { FONT_CAP, P, R } from '../../paper/tokens'
import { PressableTouch } from '../../ui/PressableTouch'
import { useSwipeToDismiss } from '../../ui/useSwipeToDismiss'
import { CARD_H, CARD_W, type ShareCardProps, type ShareTone } from './cardParts'
import { ShareCardScorecard } from './ShareCardScorecard'
import { ShareCardYardageBook } from './ShareCardYardageBook'
import { ShareCardAgainstPar } from './ShareCardAgainstPar'
import { ShareCardHeroNumber } from './ShareCardHeroNumber'
import { ShareCardStrokesGained } from './ShareCardStrokesGained'

type StyleId = 1 | 2 | 3 | 4 | 5

const STYLES: { id: StyleId; name: string; Card: ComponentType<ShareCardProps> }[] = [
  { id: 1, name: 'Scorecard', Card: ShareCardScorecard },
  { id: 2, name: 'Yardage book', Card: ShareCardYardageBook },
  { id: 3, name: 'Par line', Card: ShareCardAgainstPar },
  { id: 4, name: 'Big number', Card: ShareCardHeroNumber },
  { id: 5, name: 'Strokes gained', Card: ShareCardStrokesGained },
]

// The style and tone last shared, per device. First use: style 4, light.
const KEY = 'oga.share-card-v1'
const DEFAULT = { style: 4 as StyleId, tone: 'light' as ShareTone }

async function readChoice(): Promise<typeof DEFAULT> {
  try {
    const raw = await AsyncStorage.getItem(KEY)
    const [s, t] = (raw ?? '').split(':')
    const style = Number(s) as StyleId
    return {
      style: STYLES.some((x) => x.id === style) ? style : DEFAULT.style,
      tone: t === 'dark' ? 'dark' : 'light',
    }
  } catch {
    return DEFAULT
  }
}

function saveChoice(style: StyleId, tone: ShareTone) {
  AsyncStorage.setItem(KEY, `${style}:${tone}`).catch(() => {})
}

const PEEK_SIDE = 30
const CARD_GAP = 12

// The exported PNG is 1080 × 1350. Android sizes the capture in pixels, iOS in
// points (it renders at the screen scale).
const OUT_W = 1080

// Share opens this sheet (#1437): swipe or step through the card styles
// (strokes gained only when the round has SG), pick light or dark, Share.
// The chosen card is also drawn full size off screen: that's what is captured.
export function ShareChooser({ model, visible, onClose }: { model: ShareCardModel; visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets()
  const { height: winH } = useWindowDimensions()
  const styles = STYLES.filter((s) => s.id !== 5 || model.sg != null)
  const [style, setStyle] = useState<StyleId>(DEFAULT.style)
  const [tone, setTone] = useState<ShareTone>(DEFAULT.tone)
  const [pageW, setPageW] = useState(0)
  const [sharing, setSharing] = useState(false)
  // PST-15: the capture itself (the preview's print sheen). No 'Shared' after:
  // the sheet resolves the same whether sent or cancelled, so it would lie.
  const [rendering, setRendering] = useState(false)
  // Share waits for the remembered choice, or it could capture the default.
  const [loaded, setLoaded] = useState(false)
  const scroller = useRef<ScrollView>(null)
  const captureTarget = useRef<View>(null)

  useEffect(() => {
    if (!visible) return
    let active = true
    readChoice().then((saved) => {
      if (!active) return
      setStyle(saved.style)
      setTone(saved.tone)
      setLoaded(true)
    })
    return () => {
      active = false
      // Reset on close, so the next open starts unloaded: a stale true
      // started a play that the load then restarted (#1842).
      setLoaded(false)
    }
  }, [visible])

  // A remembered style 5 on a round with no SG falls back to the default.
  const current = styles.find((s) => s.id === style) ?? styles.find((s) => s.id === DEFAULT.style)!
  const index = styles.indexOf(current)
  // Each page is the sheet less 30 dp a side, so 24 dp of the next card peeks
  // in past a 12 dp gap (PST-13).
  const itemW = Math.max(0, pageW - 2 * PEEK_SIDE)
  const scale = pageW > 0 ? Math.min((itemW - CARD_GAP) / CARD_W, (winH * 0.52) / CARD_H) : 0

  useEffect(() => {
    if (pageW > 0) scroller.current?.scrollTo({ x: index * itemW, animated: false })
  }, [pageW, itemW, index])

  // The style name fades in on each new page (140 ms; none under Reduce Motion).
  const reduce = useReducedMotion()
  const nameO = useSharedValue(1)
  useEffect(() => {
    if (reduce) return
    nameO.value = 0
    nameO.value = withTiming(1, { duration: 140 })
  }, [current.id, reduce, nameO])
  const nameStyle = useAnimatedStyle(() => ({ opacity: nameO.value }))

  // The settled page's preview draws itself on open and after each page
  // change (PST-14); the captured copy never plays. Until the remembered
  // choice loads it holds its first frame (play 0), never the finished card.
  const [playKey, setPlayKey] = useState(0)
  useEffect(() => {
    if (visible && loaded) setPlayKey((k) => k + 1)
  }, [visible, loaded, current.id])

  // Nothing changes the card while it's being captured.
  function choose(next: StyleId, nextTone: ShareTone = tone) {
    if (sharing) return
    setStyle(next)
    setTone(nextTone)
  }
  function close() {
    if (!sharing) onClose()
  }
  // Swipe down on the grabber and title to close, as the round's other sheets (PST-16).
  const { pan, cardStyle } = useSwipeToDismiss(close, visible)
  pan.enabled(!sharing)

  function pick(next: StyleId) {
    if (sharing || next === current.id) return
    haptic('tick')
    choose(next)
  }

  function step(by: number) {
    const next = styles[index + by]
    if (next) pick(next.id)
  }

  async function share() {
    if (sharing || !loaded || !captureTarget.current) return
    haptic('confirm')
    setSharing(true)
    setRendering(true)
    try {
      const k = Platform.OS === 'ios' ? PixelRatio.get() : 1
      const uri = await captureRef(captureTarget, {
        format: 'png',
        quality: 1,
        result: 'tmpfile',
        width: OUT_W / k,
        height: (OUT_W * CARD_H) / CARD_W / k,
      }).finally(() => setRendering(false))
      if (!(await Sharing.isAvailableAsync())) {
        Alert.alert('Sharing unavailable', 'This device cannot share files.')
        return
      }
      // Resolves when the sheet closes, sent or not (expo-sharing 14: iOS
      // completionWithItemsHandler, Android onActivityResult); neither says which.
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share round' })
      saveChoice(current.id, tone)
    } catch (err) {
      // console.error is what reaches logcat on a device build.
      // eslint-disable-next-line no-console
      console.error('[round/share]', err)
      Alert.alert('Share failed', (err as Error).message)
    } finally {
      setSharing(false)
    }
  }

  const Card = current.Card
  return (
    <>
      {visible && (
        // Off screen, full size, never seen: collapsable={false} keeps the
        // subtree the rasteriser reads.
        <View pointerEvents="none" collapsable={false} style={{ position: 'absolute', left: -10000, top: 0 }}>
          <View ref={captureTarget} collapsable={false}>
            <Card model={model} tone={tone} />
          </View>
        </View>
      )}
      <Modal
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="slide"
        visible={visible}
        onRequestClose={close}
      >
        <GestureHandlerRootView style={{ flex: 1, backgroundColor: P.scrim, justifyContent: 'flex-end' }}>
          <Pressable
            accessibilityLabel="Close"
            onPress={close}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
          />
          <Animated.View style={cardStyle}>
          <PaperSurface
            fill={P.raised}
            style={{
              borderTopWidth: 1,
              borderColor: P.ink,
              borderTopLeftRadius: R,
              borderTopRightRadius: R,
              paddingTop: 8,
              paddingHorizontal: 16,
              paddingBottom: insets.bottom + 16,
            }}
          >
            <GestureDetector gesture={pan}>
              <View>
                <View style={{ alignSelf: 'center', width: 36, height: 3, backgroundColor: P.ink, marginBottom: 8 }} />
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 22, lineHeight: 27, color: P.ink }]}>
                    Share round
                  </Text>
                  <Key accessibilityLabel="Close" onPress={onClose} disabled={sharing} faceStyle={{ minHeight: 44, paddingHorizontal: 14 }}>
                    <KeyText disabled={sharing}>Close</KeyText>
                  </Key>
                </View>
              </View>
            </GestureDetector>

            <View onLayout={(e) => setPageW(Math.round(e.nativeEvent.layout.width))} style={{ marginTop: 14 }}>
              {pageW > 0 && (
                <ScrollView
                  ref={scroller}
                  horizontal
                  snapToInterval={itemW}
                  decelerationRate="fast"
                  disableIntervalMomentum
                  scrollEnabled={!sharing}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: PEEK_SIDE }}
                  contentOffset={{ x: index * itemW, y: 0 }}
                  onMomentumScrollEnd={(e) => {
                    const next = styles[Math.round(e.nativeEvent.contentOffset.x / itemW)]
                    if (next) pick(next.id)
                  }}
                >
                  {styles.map(({ id, name, Card: Preview }) => (
                    <View key={id} style={{ width: itemW, alignItems: 'center' }}>
                      <View
                        accessible
                        accessibilityLabel={`${name} card, ${tone}`}
                        style={{ width: CARD_W * scale, height: CARD_H * scale, borderWidth: 1, borderColor: P.ink, overflow: 'hidden' }}
                      >
                        <View style={{ transform: [{ scale }], transformOrigin: 'left top' }}>
                          {id === current.id ? (
                            <ToneSwap tone={tone} render={(t, still) => <Preview model={model} tone={t} play={still ? undefined : loaded ? playKey : 0} />} />
                          ) : (
                            <Preview model={model} tone={tone} />
                          )}
                        </View>
                        {id === current.id && <PrintSheen on={rendering} height={CARD_H * scale} />}
                      </View>
                    </View>
                  ))}
                </ScrollView>
              )}
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12 }}>
              <Key accessibilityLabel="Previous style" onPress={() => step(-1)} pressHaptic={false} disabled={sharing || index === 0} faceStyle={{ width: 44, minHeight: 44 }}>
                <Icon.prev size={22} color={index === 0 ? P.ink35 : P.ink} />
              </Key>
              <View style={{ flex: 1, alignItems: 'center' }}>
                <Animated.Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 15, color: P.ink }, nameStyle]}>
                  {current.name}
                </Animated.Text>
                {/* One small card per style; the chosen one is pressed onto its ledge. */}
                <View style={{ flexDirection: 'row' }}>
                  {styles.map((s) => {
                    const on = s.id === current.id
                    return (
                      <PressableTouch
                        key={s.id}
                        accessibilityRole="button"
                        accessibilityLabel={`${s.name} style`}
                        accessibilityState={{ selected: on }}
                        onPress={() => pick(s.id)}
                        disabled={sharing}
                        style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
                      >
                        <View style={{ width: 14, height: 20 }}>
                          <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 18, backgroundColor: P.ink, borderRadius: 1 }} />
                          <View
                            style={{
                              width: 14,
                              height: 18,
                              borderWidth: 1,
                              borderColor: P.ink,
                              borderRadius: 1,
                              backgroundColor: on ? P.well : P.raised,
                              transform: [{ translateY: on ? 2 : 0 }],
                            }}
                          />
                        </View>
                      </PressableTouch>
                    )
                  })}
                </View>
              </View>
              <Key
                accessibilityLabel="Next style"
                onPress={() => step(1)}
                pressHaptic={false}
                disabled={sharing || index === styles.length - 1}
                faceStyle={{ width: 44, minHeight: 44 }}
              >
                <Icon.next size={22} color={index === styles.length - 1 ? P.ink35 : P.ink} />
              </Key>
            </View>

            <Rocker
              style={{ marginTop: 14 }}
              options={[
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
              value={tone}
              onChange={(t) => t && choose(current.id, t)}
            />

            <Key
              accessibilityLabel="Share"
              tone="primary"
              pressHaptic={false}
              onPress={share}
              disabled={sharing || !loaded}
              style={{ marginTop: 14 }}
              faceStyle={{ minHeight: 50, paddingHorizontal: 12, flexDirection: 'row', gap: 8 }}
            >
              <Icon.share size={18} color={sharing || !loaded ? P.ink35 : P.raised} />
              <KeyText tone="primary" bold size={16} disabled={sharing || !loaded}>
                {sharing ? 'Rendering…' : 'Share'}
              </KeyText>
            </Key>
          </PaperSurface>
          </Animated.View>
        </GestureHandlerRootView>
      </Modal>
    </>
  )
}

// Light ⇄ Dark crossfade (PST-14): the old tone stays on top and fades out
// over 200 ms (Reduce Motion 120 ms) above the new one. Each tone is its own
// layer keyed by tone, so on a swap the old card is the instance already on
// screen (now the top layer, never remounted) and only the new one mounts,
// under it. The fade starts from the new card's onLayout: rendering a card
// takes longer than the fade. The layers never trade places mid-fade: a quick
// tap back runs the top layer's opacity back up to 1 from wherever it is (a
// re-stack put the other card on top at full opacity, a one-frame cut to the
// wrong tone), and only once one layer is fully shown does the other go.
// Only the first card plays its draw-in; a card swapped in sits still.
function ToneSwap({ tone, render }: { tone: ShareTone; render: (t: ShareTone, still: boolean) => ReactNode }) {
  const reduce = useReducedMotion()
  const [s, setS] = useState<{ base: ShareTone; over: ShareTone | null; laid: boolean; swapped: boolean }>({
    base: tone,
    over: null,
    laid: true,
    swapped: false,
  })
  if (s.over === null && tone !== s.base) setS({ base: tone, over: s.base, laid: false, swapped: true })
  // The top layer's opacity. 1 whenever no swap is running, so a swap's old
  // card goes on top exactly as it was drawn.
  const o = useSharedValue(1)
  const wanted = useRef(tone)
  wanted.current = tone
  const target = s.over === null ? null : tone === s.over ? 1 : 0
  useEffect(() => {
    // The fade out waits for the new card to draw; a tap back needs nothing drawn.
    if (target === null || (target === 0 && !s.laid)) return
    // Skipped if a tap since then changed which card is wanted: that tap's
    // own fade settles it.
    const settle = (to: number) =>
      setS((c) => {
        if (c.over === null) return c
        const shown = to === 1 ? c.over : c.base
        if (shown !== wanted.current) return c
        return { ...c, base: shown, over: null }
      })
    o.value = withTiming(target, { duration: (reduce ? 120 : 200) * Math.abs(target - o.value) }, (done) => {
      if (done) runOnJS(settle)(target)
    })
  }, [target, s.laid, reduce, o])
  // Back to 1 once the faded card is gone (nothing reads it then).
  useEffect(() => {
    if (s.over === null) o.value = 1
  }, [s.over, o])
  const layers = s.over ? [s.base, s.over] : [s.base]
  return (
    <>
      {layers.map((t) => {
        const top = t === s.over
        return (
          <ToneLayer
            key={t}
            top={top}
            o={o}
            onLayout={top || s.laid ? undefined : () => setS((c) => (c.base === t ? { ...c, laid: true } : c))}
          >
            {render(t, top || s.swapped)}
          </ToneLayer>
        )
      })}
    </>
  )
}

function ToneLayer({
  top,
  o,
  onLayout,
  children,
}: {
  top: boolean
  o: SharedValue<number>
  onLayout?: () => void
  children: ReactNode
}) {
  const style = useAnimatedStyle(() => ({ opacity: top ? o.value : 1 }), [top])
  return (
    <Animated.View
      pointerEvents={top ? 'none' : 'auto'}
      onLayout={onLayout}
      style={[top && { position: 'absolute', left: 0, top: 0 }, style]}
    >
      {children}
    </Animated.View>
  )
}

// The preview 'prints' while the PNG renders (PST-15): a 1 dp paper-white
// line sweeps top to bottom, 240 ms a pass. None under Reduce Motion.
function PrintSheen({ on, height }: { on: boolean; height: number }) {
  const reduce = useReducedMotion()
  const y = useSharedValue(0)
  useEffect(() => {
    if (!on || reduce) return
    y.value = 0
    y.value = withRepeat(withTiming(1, { duration: 240, easing: Easing.linear }), -1, false)
    return () => {
      cancelAnimation(y)
      y.value = 0
    }
  }, [on, reduce, y])
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.value * height }] }))
  if (!on || reduce) return null
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: 'absolute', left: 0, right: 0, top: 0, height: 1, backgroundColor: P.raised }, style]}
    />
  )
}

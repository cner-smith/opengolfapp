import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated'
import { Link } from 'expo-router'
import { Swipeable } from 'react-native-gesture-handler'
import { formatPlayedDate, formatSG, partialRoundScore, pencilEllipse } from '@oga/core'
import { TYPE } from '../../lib/typography'
import { haptic } from '../../lib/haptics'
import { PressableTouch } from '../ui/PressableTouch'
import { PaperSurface } from '../paper/Paper'
import { PencilDraw } from '../paper/PencilDraw'
import { FONT_CAP, P } from '../paper/tokens'

export interface RoundRowData {
  id: string
  played_at: string
  total_score: number | null
  sg_total: number | null
  tee_color?: string | null
  completed_at?: string | null
  // Optional: rows cached before #727 have none.
  hole_count?: number | null
  // back_nine: whether the course has holes past 9, for isWholeRound (#1907);
  // rows cached before it have none.
  courses?: { name: string | null; back_nine?: { number: number }[] | null } | null
  hole_scores?: { score: number; holes: { number: number } | null }[] | null
}

const MUTE = '#8A8B7E'

// Tee names are stored as typed ("black"); read them in sentence case.
function teeLabel(tee: string): string {
  return `${tee.charAt(0).toUpperCase()}${tee.slice(1)} tees`
}

// Screen-reader label: TalkBack and VoiceOver read the numbers but not what
// they are, so each field is spelled out.
function a11yLabel(r: RoundRowData, partial: ReturnType<typeof partialRoundScore>, bestOf?: number): string {
  const parts = [`Round at ${r.courses?.name ?? 'unnamed course'}`, formatPlayedDate(r.played_at)]
  if (r.tee_color) parts.push(teeLabel(r.tee_color))
  if (partial) {
    parts.push(partial.note)
    if (partial.strokes > 0) parts.push(`${partial.strokes} strokes through ${partial.thru}`)
  } else if (r.total_score) parts.push(`scored ${r.total_score}`)
  if (r.sg_total != null) parts.push(`strokes gained ${formatSG(r.sg_total)}`)
  if (bestOf != null) parts.push(`Your best of the last ${bestOf}`)
  return parts.join('. ') + '.'
}

// One round in a list (#1625): Home's Recent rounds and All rounds print it
// the same way. Course over "date · tee", score, then SG. A round short of
// whole shows the strokes so far with "thru N" (#1623), never a total. Delete
// is the quiet paper word behind a swipe, and also a long-press and a
// screen-reader action, all opening the caller's confirm.
//
// The best whole round of the last `bestOf` carries a pencil ring round its
// score and says so (#1723). A `fresh` round (just arrived on Home, #1620)
// prints in, its score inks 90 ms later, and if it is the best its ring is
// drawn by hand with a success haptic. Reduce Motion: finished at once, the
// haptic kept.
export function RoundRow({
  round: r,
  onRequestDelete,
  bestOf,
  fresh = false,
  flash,
}: {
  round: RoundRowData
  onRequestDelete: (id: string, name: string) => void
  bestOf?: number
  fresh?: boolean
  /** Bump to flash the row with the well tint for 600 ms (a chart dot was tapped). */
  flash?: number
}) {
  const swipe = useRef<Swipeable>(null)
  const reduce = useReducedMotion()
  const print = fresh && !reduce
  const shown = useSharedValue(print ? 0 : 1)
  const inked = useSharedValue(print ? 0 : 1)
  useEffect(() => {
    if (!fresh) return
    if (bestOf != null) haptic('success')
    if (reduce) return
    shown.value = withTiming(1, { duration: 260, easing: Easing.out(Easing.cubic) })
    inked.value = withDelay(350, withTiming(1, { duration: 120 }))
    // Once, when the round arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fresh])
  const printStyle = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ translateY: (1 - shown.value) * 6 }] }))
  const inkStyle = useAnimatedStyle(() => ({ opacity: inked.value }))
  const tint = useSharedValue(0)
  useEffect(() => {
    if (!flash) return
    tint.value = 1
    tint.value = withTiming(0, { duration: 600 })
  }, [flash, tint])
  const tintStyle = useAnimatedStyle(() => ({ opacity: tint.value }))
  const name = r.courses?.name ?? 'Round'
  const partial = partialRoundScore(r)
  const requestDelete = () => {
    swipe.current?.close()
    onRequestDelete(r.id, r.courses?.name ?? 'this round')
  }
  const sgColor = r.sg_total == null ? MUTE : r.sg_total > 0 ? P.forest : r.sg_total < 0 ? P.neg : P.inkDim

  return (
    <Swipeable
      ref={swipe}
      overshootRight={false}
      onSwipeableOpen={() => haptic('grab')}
      renderRightActions={() => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Delete round at ${name}`}
          onPress={requestDelete}
          style={{
            justifyContent: 'center',
            alignItems: 'center',
            paddingHorizontal: 22,
            borderBottomWidth: 1,
            borderLeftWidth: 1,
            borderColor: P.line,
          }}
        >
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.neg, fontSize: 14 }]}>
            Delete
          </Text>
        </Pressable>
      )}
    >
      {/* Opaque paper (grain included) so the Delete stays hidden behind the row. */}
      <Animated.View style={printStyle}>
      <PaperSurface>
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: P.well }, tintStyle]} />
        <Link href={`/(app)/round/${r.id}`} asChild>
          <PressableTouch
            onLongPress={requestDelete}
            accessibilityLabel={a11yLabel(r, partial, bestOf)}
            accessibilityHint="Opens round detail"
            accessibilityActions={[{ name: 'delete', label: 'Delete round' }]}
            onAccessibilityAction={(e) => {
              if (e.nativeEvent.actionName === 'delete') requestDelete()
            }}
            android_ripple={{ color: 'rgba(31,61,44,0.10)' }}
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingVertical: 14,
              paddingHorizontal: 4,
              borderBottomWidth: 1,
              borderColor: P.line,
            }}
          >
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text
                maxFontSizeMultiplier={FONT_CAP}
                numberOfLines={2}
                style={[TYPE.serif, { color: P.ink, fontSize: 19, lineHeight: 24 }]}
              >
                {name}
              </Text>
              <Text
                maxFontSizeMultiplier={FONT_CAP}
                numberOfLines={1}
                style={[TYPE.body, { color: P.inkDim, fontSize: 13, marginTop: 3 }]}
              >
                {formatPlayedDate(r.played_at)}
                {r.tee_color ? ` · ${teeLabel(r.tee_color)}` : ''}
                {partial ? (
                  <Text style={{ color: partial.ended ? P.inkDim : P.warn }}>{` · ${partial.note}`}</Text>
                ) : null}
              </Text>
              {bestOf != null && (
                <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.bodyItalic, { color: P.inkDim, fontSize: 12, marginTop: 2 }]}>
                  Your best of the last {bestOf}
                </Text>
              )}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 14 }}>
              <Animated.View style={inkStyle}>
                <Score round={r} partial={partial} ring={bestOf != null ? <BestRing id={r.id} draw={fresh} /> : null} />
              </Animated.View>
              {/* A partial round's SG column stays empty unless it has one. */}
              {partial && r.sg_total == null ? <View style={{ minWidth: 44 }} /> : (
                <Text
                  maxFontSizeMultiplier={FONT_CAP}
                  style={[
                    r.sg_total == null ? TYPE.serifUpright : TYPE.serif,
                    { color: sgColor, fontSize: r.sg_total == null ? 14 : 15, minWidth: 44, textAlign: 'right', fontVariant: ['tabular-nums'] },
                  ]}
                >
                  {r.sg_total == null ? '—' : formatSG(r.sg_total)}
                </Text>
              )}
            </View>
          </PressableTouch>
        </Link>
      </PaperSurface>
      </Animated.View>
    </Swipeable>
  )
}

// The score column. "No value" is one glyph everywhere: a 14 px ink-mute dash.
// A ring is centred on the figure's own box, so the row's baseline alignment
// and the font scale can't pull it off the digits (#1723).
function Score({ round: r, partial, ring }: { round: RoundRowData; partial: ReturnType<typeof partialRoundScore>; ring: ReactNode }) {
  const figure = partial ? partial.strokes : r.total_score ?? 0
  if (figure <= 0) {
    return (
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serifUpright, { color: MUTE, fontSize: 14 }]}>
        —
      </Text>
    )
  }
  return (
    <View style={{ alignItems: 'flex-end' }}>
      <View>
        {ring ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>{ring}</View> : null}
        <Text
          maxFontSizeMultiplier={FONT_CAP}
          style={[TYPE.serifUpright, { color: partial ? P.inkDim : P.ink, fontSize: 24, fontVariant: ['tabular-nums'], includeFontPadding: false }]}
        >
          {figure}
        </Text>
      </View>
      {partial && (
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12 }]}>
          thru {partial.thru}
        </Text>
      )}
    </View>
  )
}

// Pencil ring round the best score: core pencilEllipse(22, 16), seeded by the
// round so it stays the same; drawn over 500 ms once the score has inked.
// Grows with the font scale, as the figure does.
const seedOf = (id: string) => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7)
function BestRing({ id, draw }: { id: string; draw: boolean }) {
  const marks = useMemo(() => pencilEllipse(22, 16, 500, seedOf(id)), [id])
  const scale = Math.min(useWindowDimensions().fontScale, FONT_CAP)
  return (
    <PencilDraw
      marks={marks}
      width={56 * scale}
      height={42 * scale}
      viewBox="-28 -21 56 42"
      play={draw}
      delay={470}
      duration={500}
    />
  )
}

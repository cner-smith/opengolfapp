import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { BackHandler, Pressable, Text, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated'
import Svg, { Path } from 'react-native-svg'
import { useAuth } from '../../hooks/useAuth'
import { markSeenFlags, seenFlags } from '../../lib/seenFlags'
import { TYPE } from '../../lib/typography'
import { HardShadow, Key, KeyText } from '../paper/Paper'
import { FONT_CAP, P, R } from '../paper/tokens'

// Coach marks (#900): a step-through spotlight over the round screens. Each
// control wraps itself in <CoachTarget id>, a screen lists the steps for its
// current state, and <CoachOverlay> dims everything but one target at a time
// with a paper note beside it. The same overlay is the first-time tutorial
// (unseen steps only, opened on its own) and the header "?" (every step).

export interface CoachStep {
  id: string
  title: string
  body: string
}
type Rect = { x: number; y: number; w: number; h: number }
type Measure = () => Promise<Rect | null>

const Ctx = createContext<Map<string, Measure> | null>(null)
// The scroll view a target sits in, if any: a target scrolled under the
// header is still inside the window but can't be seen.
const ClipCtx = createContext<RefObject<View | null> | null>(null)

/** Wraps a scroll view, so tips skip targets scrolled out of it. */
export function CoachClip({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const ref = useRef<View>(null)
  return (
    <ClipCtx.Provider value={ref}>
      <View ref={ref} collapsable={false} style={style}>
        {children}
      </View>
    </ClipCtx.Provider>
  )
}

function rectOf(v: View | null | undefined): Promise<Rect | null> {
  return new Promise((resolve) => {
    if (!v) return resolve(null)
    v.measureInWindow((x, y, w, h) => resolve(w > 0 && h > 0 ? { x, y, w, h } : null))
  })
}

// A tall target (the whole card) counts once this much of it shows.
const MIN_SHOWN = 120

/** The part of `r` inside `box`, or null when too little of it shows to point at. */
export function shownPart(r: Rect, box: Rect): Rect | null {
  const x = Math.max(r.x, box.x)
  const y = Math.max(r.y, box.y)
  const w = Math.min(r.x + r.w, box.x + box.w) - x
  const h = Math.min(r.y + r.h, box.y + box.h) - y
  if (w < Math.min(r.w, MIN_SHOWN) - 1 || h < Math.min(r.h, MIN_SHOWN) - 1) return null
  return { x, y, w, h }
}

export function CoachProvider({ children }: { children: ReactNode }) {
  const registry = useRef(new Map<string, Measure>()).current
  return <Ctx.Provider value={registry}>{children}</Ctx.Provider>
}

/** Wraps a control so the overlay can find it on screen. */
export function CoachTarget({ id, children, style }: { id: string; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const registry = useContext(Ctx)
  const clip = useContext(ClipCtx)
  const ref = useRef<View>(null)
  useEffect(() => {
    if (!registry) return
    const measure: Measure = async () => {
      const [r, box] = await Promise.all([rectOf(ref.current), clip ? rectOf(clip.current) : null])
      return r && box ? shownPart(r, box) : r
    }
    registry.set(id, measure)
    return () => {
      if (registry.get(id) === measure) registry.delete(id)
    }
  }, [registry, clip, id])
  return (
    <View ref={ref} collapsable={false} style={style}>
      {children}
    </View>
  )
}

const SEEN_KEY = (id: string) => `oga.coach-v1.${id}`

/** Steps of `steps` this account hasn't been shown yet (see lib/seenFlags). */
export async function unseenSteps(userId: string, steps: CoachStep[]): Promise<CoachStep[]> {
  const seen = await seenFlags(userId, steps.map((s) => SEEN_KEY(s.id)))
  return steps.filter((_, i) => !seen[i])
}

const PAD = 6
const NOTE_W = 300
// The scrim breathes (#1124), a sweep each way, so the eye goes to the spotlit
// control. Reduced motion holds it at the top value.
const SCRIM_TOP = 0.62
const SCRIM_LOW = 0.5
const SCRIM_SWEEP_MS = 1600

/**
 * Full-screen spotlight. Mount it last inside the screen's root (absolute,
 * over everything). Steps whose target isn't on screen are skipped.
 */
export function CoachOverlay({ steps, onClose }: { steps: CoachStep[] | null; onClose: () => void }) {
  const registry = useContext(Ctx)
  const { user } = useAuth()
  const { width: W, height: H } = useWindowDimensions()
  const rootRef = useRef<View>(null)
  const [shown, setShown] = useState<{ step: CoachStep; rect: Rect }[] | null>(null)
  const [i, setI] = useState(0)

  // A target's rect relative to this overlay's own window origin; null when
  // it's off screen (a scrolled card), so that step is skipped.
  const measureRel = useCallback(async (id: string): Promise<Rect | null> => {
    const root = await rectOf(rootRef.current)
    const r = await registry?.get(id)?.()
    if (!r) return null
    if (!root) return r
    return shownPart({ ...r, x: r.x - root.x, y: r.y - root.y }, { x: 0, y: 0, w: root.w, h: root.h })
  }, [registry])

  // Measure every target on open to drop the ones not on screen (the dock and
  // wheel move between states).
  useEffect(() => {
    if (!steps || !registry) return setShown(null)
    let live = true
    void (async () => {
      const out: { step: CoachStep; rect: Rect }[] = []
      for (const step of steps) {
        const r = await measureRel(step.id)
        if (r) out.push({ step, rect: r })
      }
      if (!live) return
      if (!out.length) return onClose()
      setI(0)
      setShown(out)
    })()
    return () => {
      live = false
    }
  }, [steps, registry])

  // ...and again as each step shows: the dock can change height after open
  // (a hint line going), which moves the keys but not a rect taken at open.
  const count = shown?.length ?? 0
  useEffect(() => {
    let live = true
    const id = shown?.[i]?.step.id
    if (!id) return
    const frame = requestAnimationFrame(() => {
      void measureRel(id).then((r) => {
        if (live && r) setShown((s) => s && s.map((e, k) => (k === i ? { ...e, rect: r } : e)))
      })
    })
    return () => {
      live = false
      cancelAnimationFrame(frame)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- shown changes on every re-measure
  }, [i, count, measureRel])

  const close = useCallback(() => {
    if (shown && user) void markSeenFlags(user.id, shown.map((s) => SEEN_KEY(s.step.id)))
    setShown(null)
    onClose()
  }, [shown, onClose, user])

  // Android Back closes the tips (newest listener runs first, so the
  // screen's own "Leave round?" handler doesn't see it).
  useEffect(() => {
    if (!steps) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      close()
      return true
    })
    return () => sub.remove()
  }, [steps, close])

  if (!steps) return null
  const cur = shown?.[i]
  const next = () => (shown && i < shown.length - 1 ? setI(i + 1) : close())
  // The root renders as soon as it's open so it can be measured; the scrim
  // waits for the first measurement. The screen behind hides itself from
  // screen readers while tips are open (Android); accessibilityViewIsModal
  // does it on iOS. The scrim's tap is for sighted players only: the note's
  // own keys are the screen reader's way through.
  return (
    <View ref={rootRef} collapsable={false} accessibilityViewIsModal style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 100 }}>
      {cur && shown && (
        <>
          <Pressable accessible={false} importantForAccessibility="no" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} onPress={next}>
            <Scrim W={W} H={H} rect={cur.rect} />
          </Pressable>
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: cur.rect.x - PAD,
              top: cur.rect.y - PAD,
              width: cur.rect.w + 2 * PAD,
              height: cur.rect.h + 2 * PAD,
              borderWidth: 2,
              borderColor: P.raised,
              borderRadius: R,
            }}
          />
          <Note
            step={cur.step}
            rect={cur.rect}
            W={W}
            H={H}
            index={i}
            count={shown.length}
            onBack={() => setI(i - 1)}
            onNext={next}
            onSkip={close}
          />
        </>
      )}
    </View>
  )
}

// The view's opacity runs on the UI thread, so a frame touches neither React nor
// the SVG, and the cutout (no paint) stays fixed.
function Scrim({ W, H, rect }: { W: number; H: number; rect: Rect }) {
  const reduceMotion = useReducedMotion()
  const opacity = useSharedValue(SCRIM_TOP)
  useEffect(() => {
    if (reduceMotion) return
    opacity.value = withRepeat(
      withTiming(SCRIM_LOW, { duration: SCRIM_SWEEP_MS, easing: Easing.inOut(Easing.sin) }),
      -1,
      true,
    )
    return () => cancelAnimation(opacity)
  }, [reduceMotion])
  const breathing = useAnimatedStyle(() => ({ opacity: opacity.value }))
  return (
    <Animated.View style={breathing}>
      <Svg width={W} height={H}>
        <Path
          fillRule="evenodd"
          fill="rgb(28,33,28)"
          d={`M0 0H${W}V${H}H0Z M${rect.x - PAD} ${rect.y - PAD}h${rect.w + 2 * PAD}v${rect.h + 2 * PAD}h${-(rect.w + 2 * PAD)}Z`}
        />
      </Svg>
    </Animated.View>
  )
}

function Note(p: {
  step: CoachStep
  rect: Rect
  W: number
  H: number
  index: number
  count: number
  onBack: () => void
  onNext: () => void
  onSkip: () => void
}) {
  const [h, setH] = useState(0)
  const insets = useSafeAreaInsets()
  const w = Math.min(NOTE_W, p.W - 32)
  const left = Math.max(16, Math.min(p.W - 16 - w, p.rect.x + p.rect.w / 2 - w / 2))
  // Below the target when it sits in the top half, above it otherwise, unless
  // only the other side fits (or, neither fitting, has more room); then kept
  // inside the safe area, over the target if it must be (a large font).
  const minTop = insets.top + 8
  const maxTop = p.H - insets.bottom - 8 - h
  const belowTop = p.rect.y + p.rect.h + PAD + 14
  const aboveTop = p.rect.y - PAD - 14 - h
  const fitsBelow = belowTop <= maxTop
  const fitsAbove = aboveTop >= minTop
  const below =
    fitsBelow === fitsAbove
      ? fitsBelow ? p.rect.y + p.rect.h / 2 < p.H / 2 : maxTop - belowTop > aboveTop - minTop
      : fitsBelow
  const top = Math.max(minTop, Math.min(maxTop, below ? belowTop : aboveTop))
  const last = p.index === p.count - 1
  return (
    <HardShadow dx={3} dy={3} style={{ position: 'absolute', left, top, width: w, opacity: h ? 1 : 0 }}>
      <View
        onLayout={(e) => setH(e.nativeEvent.layout.height)}
        style={{ backgroundColor: P.raised, borderWidth: 1, borderColor: P.ink, borderRadius: R, padding: 14 }}
      >
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 19, lineHeight: 24, color: P.ink }]}>
          {p.step.title}
        </Text>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 14, lineHeight: 20, color: P.ink, marginTop: 4 }]}>
          {p.step.body}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12, gap: 8 }}>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 12, color: P.inkDim, flex: 1 }]}>
            {p.index + 1} of {p.count}
          </Text>
          {!last && (
            <Pressable accessibilityRole="button" accessibilityLabel="Skip tips" onPress={p.onSkip} hitSlop={8}>
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 13, color: P.inkDim, marginRight: 4 }]}>
                Skip
              </Text>
            </Pressable>
          )}
          {p.index > 0 && (
            <Key accessibilityLabel="Previous tip" onPress={p.onBack} faceStyle={{ minHeight: 36, paddingHorizontal: 12 }}>
              <KeyText size={13}>Back</KeyText>
            </Key>
          )}
          <Key accessibilityLabel={last ? 'Done' : 'Next tip'} tone="primary" onPress={p.onNext} faceStyle={{ minHeight: 36, paddingHorizontal: 14 }}>
            <KeyText tone="primary" bold size={13}>
              {last ? 'Done' : 'Next'}
            </KeyText>
          </Key>
        </View>
      </View>
    </HardShadow>
  )
}

/**
 * Tutorial + help for one screen. `steps` is what the screen shows right now
 * (null while something else is up — a sheet, a dialog). Each time it changes,
 * any steps of `tour` (default: all of `steps`) the player hasn't seen open on
 * their own after a beat; `openHelp` shows all of `steps`.
 */
export function useCoach(steps: CoachStep[] | null, tour: CoachStep[] | null = steps) {
  const [open, setOpen] = useState<CoachStep[] | null>(null)
  const { user } = useAuth()
  const userId = user?.id
  useEffect(() => {
    if (!steps || !tour || !userId) return
    let live = true
    const t = setTimeout(() => {
      void unseenSteps(userId, tour).then((u) => live && u.length && setOpen((cur) => cur ?? u))
    }, 700)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [steps, tour, userId])
  return {
    steps: open,
    /** False while the screen has no tips to show (a sheet or view covers it). */
    available: steps != null,
    openHelp: () => steps && setOpen(steps),
    close: () => setOpen(null),
  }
}

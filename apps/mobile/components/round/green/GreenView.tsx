import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Image, Linking, Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  Easing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type AnimatedStyle,
} from 'react-native-reanimated'
import Svg, { Defs, Line, LinearGradient, Polyline, Rect as SvgRect, Stop } from 'react-native-svg'
import {
  bothEndsWords,
  falseFront,
  formatDistance,
  greenHeading,
  haversineYards,
  greenLayersVisible,
  greenMiddle,
  pinSheet,
  greenHeightWords,
  shapePhrase,
  slopeKey,
  steepnessTerm,
  type DistanceUnit,
  type GeoPoint,
  type PinSheet,
  lidarCredit,
  greenReadLines,
  greenSourceLine,
  outlineOnlyWords,
  GREEN_DATA_HELP_LINE,
  GREEN_DATA_URL,
  greenDataHelpShown,
  endPictures,
  firstPictures,
  switchPictures,
  type GreenPictures,
} from '@oga/core'
import { haptic } from '../../../lib/haptics'
import { TYPE } from '../../../lib/typography'
import { Key, KeyText, Rocker } from '../../paper/Paper'
import { RollSwap } from '../../paper/RollSwap'
import { Primary } from '../../paper/Dock'
import { Icon } from '../../paper/icons'
import { MAP_KEY, P } from '../../paper/tokens'
import { fitGreen, fitGreenWithBars, GreenDrawing, screenFrame, type ScreenFrame, type GreenMode } from './GreenDrawing'
import { keyColor, sendGreenReport, SLOPE_FULL_PCT, useGreenMaps, type PreparedGreen } from './greenData'
import { GreenMapLayers } from './GreenMapLayers'
import { addFixLater, dropFixLater, GreenRedraw } from './GreenRedraw'
import { fadeTop, PictureSlot, type TopOpacity } from './PictureSlot'
import { BunkersOnMap, withSand } from './Bunkers'

// The green view (#1381, design locked on #1379). Nothing is on the map
// until the player asks: a mini green key sits at the top of the key column,
// and a tap grows it into the view (Plain | Height | Slope, the pin-sheet
// bars, the read). The pin is set here by dragging the flag, as the Pin key
// did; a hole with no outline gets a flag key that leads to the map's
// placement mode. Measurements only, never advice.

const PACE_M = 0.9144
const EASE = Easing.out(Easing.cubic)
const MODE_KEY = (userId: string | undefined) => `oga.green-view-v1.${userId ?? 'anon'}`
const KEY_W = 124
const MINI = { w: 110, h: 64 }

type Rect = { x: number; y: number; w: number; h: number }

export interface GreenViewInput {
  courseId: string | undefined
  holes: { id: string; number: number; loop_of: string | null }[]
  /** The hole on screen; a loop hole reads its front-nine hole's green. */
  hole: { id: string; loop_of: string | null } | null
  holeNumber: number
  roundId: string | undefined
  /** A live round asks "after the round or now?"; a past round goes straight to the redraw. */
  askWhen: boolean
  pin: GeoPoint | null
  ball: GeoPoint | null
  previousShots: GeoPoint[]
  tee: GeoPoint | null
  userId: string | undefined
  offline: boolean
  unit: DistanceUnit
  pinPlacementOpen: boolean
  onSetPin: (p: GeoPoint) => unknown
  onStartPinPlacement: () => void
  onCancelPinPlacement: () => void
}

export function useGreenView(i: GreenViewInput): {
  key: ReactNode
  view: ReactNode
  mapLayers: ReactNode
  open: boolean
  close: () => void
  /** The course has green maps (a past round's rocker drops its Pin then). */
  hasGreens: boolean
} {
  const { loaded, greens, saveMine } = useGreenMaps(i.courseId, i.holes, i.holeNumber, i.userId, i.offline)
  const greenId = i.hole ? i.hole.loop_of ?? i.hole.id : null
  const green = greenId ? greens.get(greenId) ?? null : null
  // #1851: on Android, react-native-svg draws an <Image> only from Fresco's
  // decoded-bitmap cache; on a miss it decodes in the background and draws the
  // picture without it, then again when the decode lands (ImageView.java draw).
  // So the first Slope or Height of a session drew its marks over a bare fill,
  // then redrew. Image.getSize decodes the same request into that cache
  // (ImageLoaderModule.getSize, fetchDecodedImage), off the UI thread. It runs
  // for the hole on screen, not when the view opens: opened straight into
  // Slope, the decode raced the first draw and lost (#1862).
  // iOS loads the picture through its own async path either way.
  const onScreen = green && typeof green.lidar === 'object' ? green.lidar : null
  useEffect(() => {
    if (Platform.OS !== 'android') return
    for (const uri of [onScreen?.slopeUri, onScreen?.heightUri]) if (uri) Image.getSize(uri).catch(() => {})
  }, [onScreen?.slopeUri, onScreen?.heightUri])
  // Fix this green (#1504): "Look off?" asks what's off (#1415). The outline asks
  // when (the round keeps going), then the redraw; the slopes are reported.
  const [fix, setFix] = useState<'what' | 'when' | 'redraw' | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const justSaved = useRef(false)
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2600)
    return () => clearTimeout(t)
  }, [toast])
  const [from, setFrom] = useState<Rect | null>(null)
  const [closing, setClosing] = useState(false)
  const [mode, setModeState] = useState<GreenMode>('plain')
  const [flipped, setFlipped] = useState(false)
  const [mapOn, setMapOn] = useState(false)
  const [paceOn, setPaceOn] = useState(false)
  // Greenside bunkers (#457): B on the map by default, C (pin-to-bunker paces) off.
  const [sandMapOn, setSandMapOn] = useState(true)
  const [sandPacesOn, setSandPacesOn] = useState(false)
  // The view's flag is held: the map sets its other green effects aside too (#1385).
  const [held, setHeld] = useState(false)

  useEffect(() => {
    let live = true
    AsyncStorage.getItem(MODE_KEY(i.userId))
      .then((v) => live && (v === 'height' || v === 'slope' || v === 'plain') && setModeState(v))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [i.userId])
  const setMode = (m: GreenMode) => {
    setModeState(m)
    AsyncStorage.setItem(MODE_KEY(i.userId), m).catch(() => undefined)
  }
  useEffect(() => {
    setFrom(null)
    setFix(null)
  }, [i.holeNumber])

  // Up the green as the hole map opens (tee to green, core greenHeading), as web reads it.
  const approach = useMemo(() => {
    if (!green) return 0
    const starts = [i.tee, ...i.previousShots, i.ball].filter((p): p is GeoPoint => p != null)
    return Math.round(greenHeading(green.ring, i.tee, starts) ?? 0)
  }, [green?.ring, i.ball?.lat, i.ball?.lng, i.previousShots, i.tee?.lat, i.tee?.lng])
  const frame = useMemo(() => (green ? screenFrame(green.ring, approach) : null), [green?.ring, approach])
  const sheet = useMemo(() => (green && i.pin ? pinSheet(green.ring, i.pin, approach) : null), [green?.ring, i.pin, approach])

  const open = from != null
  const close = () => setClosing(true)
  const fixLater = () => {
    if (i.userId && i.roundId && greenId) void addFixLater(i.userId, { roundId: i.roundId, holeId: greenId, holeNumber: i.holeNumber })
    setFix(null)
    close()
    setToast(`Hole ${i.holeNumber} green saved for after your round`)
  }
  const report = async (reason: 'slopes' | 'rebuilt') => {
    setFix(null)
    if (greenId) setToast(await sendGreenReport(greenId, reason))
  }

  const key = (
    <GreenKey
      green={green}
      frame={frame}
      pin={i.pin}
      ball={i.ball}
      sheet={sheet}
      holeNumber={i.holeNumber}
      pinPlacementOpen={i.pinPlacementOpen}
      onCancelPinPlacement={i.onCancelPinPlacement}
      onOpen={(r) => {
        setClosing(false)
        setFrom(r)
      }}
    />
  )

  const view =
    fix === 'redraw' && green && greenId ? (
      <GreenRedraw
        holeNumber={i.holeNumber}
        ours={green.ours}
        pin={i.pin}
        survey={lidarCredit(green.gridSource)}
        onSave={async (drawn) => {
          const err = await saveMine(greenId, drawn)
          if (!err && i.userId && i.roundId) void dropFixLater(i.userId, i.roundId, greenId)
          justSaved.current = !err
          return err
        }}
        // Cancel goes back to the green; Done, once saved, to the map.
        onClose={() => {
          setFix(null)
          if (justSaved.current) setFrom(null)
          justSaved.current = false
        }}
      />
    ) : open ? (
    <GreenDetail
      key={i.holeNumber}
      green={loaded ? green : null}
      loaded={loaded}
      frame={frame}
      approach={approach}
      pin={i.pin}
      ball={i.ball}
      holeNumber={i.holeNumber}
      unit={i.unit}
      from={from}
      closing={closing}
      onClosed={() => {
        setFrom(null)
        setClosing(false)
      }}
      onClose={close}
      mode={mode}
      onMode={setMode}
      flipped={flipped}
      onFlip={() => setFlipped((f) => !f)}
      mapOn={mapOn}
      onMapOn={setMapOn}
      paceOn={paceOn}
      onPaceOn={setPaceOn}
      sandMapOn={sandMapOn}
      onSandMapOn={setSandMapOn}
      sandPacesOn={sandPacesOn}
      onSandPacesOn={setSandPacesOn}
      onSetPin={i.onSetPin}
      onStartPinPlacement={i.onStartPinPlacement}
      onHold={setHeld}
      ask={fix === 'what' || fix === 'when' ? fix : null}
      onFix={(f) => (f === 'later' ? fixLater() : setFix(f === 'when' && !i.askWhen ? 'redraw' : f))}
      onReport={report}
    />
  ) : null
  const shown = toast ? (
    <>
      {view}
    <View pointerEvents="none" style={{ position: 'absolute', left: 20, right: 20, top: 140, zIndex: 30, backgroundColor: P.ink, borderRadius: 6, paddingHorizontal: 16, paddingVertical: 14 }}>
      <Text style={[TYPE.body, { fontSize: 16, color: P.raised }]}>{toast}</Text>
    </View>
    </>
  ) : view

  const lidar = green && typeof green.lidar === 'object' ? green.lidar : null
  const greenOn = (mapOn && lidar && mode !== 'plain') || paceOn
  // B: on the map whenever this green has bunkers, view open or not.
  const sandOn = sandMapOn && (green?.bunkers.length ?? 0) > 0
  const middle = useMemo(() => (green ? greenMiddle(green.ring) : null), [green?.ring])
  const mapLayers =
    green && middle && !i.pinPlacementOpen && (greenOn || sandOn) ? (
      <>
        {greenOn && <GreenMapLayers green={green} mode={mapOn && lidar ? mode : 'plain'} approach={approach} pin={i.pin} paceLines={paceOn} held={held} />}
        {sandOn && <BunkersOnMap bunkers={green.bunkers} ball={i.ball} greenMiddle={middle} unit={i.unit} held={held} />}
      </>
    ) : null

  return { key, view: shown, mapLayers, open, close, hasGreens: greens.size > 0 }
}

// ---------- the key ----------
function GreenKey({
  green,
  frame,
  pin,
  ball,
  sheet,
  holeNumber,
  pinPlacementOpen,
  onCancelPinPlacement,
  onOpen,
}: {
  green: PreparedGreen | null
  frame: ScreenFrame | null
  pin: GeoPoint | null
  ball: GeoPoint | null
  sheet: PinSheet | null
  holeNumber: number
  pinPlacementOpen: boolean
  onCancelPinPlacement: () => void
  onOpen: (from: Rect) => void
}) {
  const ref = useRef<View>(null)
  const [down, setDown] = useState(false)
  const openFromHere = () => {
    if (ref.current) ref.current.measureInWindow((x, y, w, h) => onOpen({ x, y, w, h }))
    else onOpen({ x: 0, y: 0, w: KEY_W, h: 46 })
  }

  if (!green || !frame) {
    // No outline: the flag key, at the old Pin key's height.
    return (
      <View ref={ref} collapsable={false}>
        <Key
          accessibilityLabel={pinPlacementOpen ? 'Cancel pin placement' : 'Pin: open the green'}
          onPress={() => {
            haptic(pinPlacementOpen ? 'toggleOff' : 'toggleOn')
            if (pinPlacementOpen) onCancelPinPlacement()
            else openFromHere()
          }}
          latched={pinPlacementOpen}
          pressHaptic={false}
          glass
          style={{ width: KEY_W }}
          faceStyle={{ height: 46, gap: 1 }}
        >
          <Icon.pin size={20} />
          <KeyText size={11} bold={pinPlacementOpen}>
            Pin
          </KeyText>
        </Key>
      </View>
    )
  }

  const drawn = withSand(frame, green.bunkers)
  const layout = fitGreen(drawn, MINI.w, MINI.h, 0.88)
  // The flag grows with the drawing, so it never hides a small green.
  const flagH = Math.max(12, Math.min(24, 0.45 * Math.min(MINI.w, (frame.box.y1 - frame.box.y0) * layout.s)))
  return (
    <Pressable
      ref={ref}
      collapsable={false}
      accessibilityRole="button"
      accessibilityLabel={sheet ? `Green: ${Math.round(sheet.onPaces)} paces on, ${Math.round(sheet.sidePaces)} from the ${sheet.side}. Open the green` : 'Green: set pin. Open the green'}
      onPress={() => {
        haptic('press')
        openFromHere()
      }}
      onPressIn={() => setDown(true)}
      onPressOut={() => setDown(false)}
      style={{ paddingBottom: 3, width: KEY_W }}
    >
      {/* Only the ledge strip under the face: the see-through face must not show a solid block. */}
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 3 - MAP_KEY.ledge, height: MAP_KEY.ledge, backgroundColor: MAP_KEY.edge, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 }} />
      <View
        style={{
          height: 100,
          alignItems: 'center',
          justifyContent: 'flex-end',
          paddingBottom: 4,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: MAP_KEY.edge,
          borderRadius: 3,
          overflow: 'hidden',
          backgroundColor: down ? MAP_KEY.pressed : MAP_KEY.face,
          transform: [{ translateY: down ? 3 : 0 }],
        }}
      >
        <GreenDrawing
          green={green}
          frame={drawn}
          layout={layout}
          width={MINI.w}
          height={MINI.h}
          mode="plain"
          pin={pin}
          ball={ball}
          sheet={sheet}
          holeNumber={holeNumber}
          flagHeight={flagH}
          mini
        />
        <Text allowFontScaling={false} style={[TYPE.serif, { fontSize: 11, lineHeight: 13, color: P.ink, paddingHorizontal: 4 }]}>
          {/* The trailing space keeps Android from clipping the italic's last figure. */}
          {sheet ? `${Math.round(sheet.onPaces)} on · ${Math.round(sheet.sidePaces)} ${sheet.side === 'left' ? 'L' : 'R'} ` : 'Set pin '}
        </Text>
        <KeyText size={11} fit>Green</KeyText>
      </View>
    </Pressable>
  )
}

// ---------- the view ----------
function GreenDetail(p: {
  green: PreparedGreen | null
  loaded: boolean
  frame: ScreenFrame | null
  approach: number
  pin: GeoPoint | null
  ball: GeoPoint | null
  holeNumber: number
  unit: DistanceUnit
  from: Rect
  closing: boolean
  onClose: () => void
  onClosed: () => void
  mode: GreenMode
  onMode: (m: GreenMode) => void
  flipped: boolean
  onFlip: () => void
  mapOn: boolean
  onMapOn: (on: boolean) => void
  paceOn: boolean
  onPaceOn: (on: boolean) => void
  sandMapOn: boolean
  onSandMapOn: (on: boolean) => void
  sandPacesOn: boolean
  onSandPacesOn: (on: boolean) => void
  onSetPin: (pin: GeoPoint) => unknown
  onStartPinPlacement: () => void
  onHold: (held: boolean) => void
  /** "Look off?" is asking what's off (#1415) or when to fix the outline (#1504). */
  ask: 'what' | 'when' | null
  onFix: (f: 'what' | 'when' | 'later' | 'redraw' | null) => void
  onReport: (reason: 'slopes' | 'rebuilt') => void
}) {
  const insets = useSafeAreaInsets()
  const reduce = useReducedMotion()
  const rootRef = useRef<View>(null)
  const [box, setBox] = useState<{ w: number; h: number; x: number; y: number } | null>(null)
  const t = useSharedValue(0)
  const dur = reduce ? 0 : 350

  useEffect(() => {
    if (!box) return
    t.value = withTiming(1, { duration: dur, easing: EASE })
  }, [box != null])
  useEffect(() => {
    if (!p.closing) return
    t.value = withTiming(0, { duration: reduce ? 0 : 300, easing: EASE }, (done) => {
      if (done) runOnJS(p.onClosed)()
    })
  }, [p.closing])

  const W = box?.w ?? 0
  const H = box?.h ?? 0
  const noOutline = p.loaded && !p.green
  const panel = { x: 10, y: 10, w: W - 20, h: noOutline ? 240 : H - 20 - insets.bottom }
  // Room under the green for the read, the checks and Done, as laid out (it
  // runs taller in Slope or Height, with bunkers, or with big text; Detail
  // measures Slope's read unseen from the start). The tallest seen so far
  // holds, so the green doesn't jump between modes. A growth under 1 dp is
  // layout rounding (the foot measured 83.8 or 84.2 by where it sat): taken,
  // it resized the green and drew both pictures again (#1851).
  const [below, setBelow] = useState(0)
  const room = below ? 92 + 6 + below + 12 : 340 + (p.green?.bunkers.length ? 76 : 0)
  const G0 = Math.max(120, Math.min(panel.w - 28, panel.h - room))
  const gsq = { x: panel.x + (panel.w - G0) / 2, y: panel.y + 92 }
  // The key's rect in this view's coordinates.
  const fr = box ? { x: p.from.x - box.x, y: p.from.y - box.y, w: p.from.w, h: p.from.h } : p.from

  const scrimStyle = useAnimatedStyle(() => ({ opacity: t.value }))
  const panelStyle = useAnimatedStyle(() => {
    const sx = fr.w / Math.max(1, panel.w)
    const sy = fr.h / Math.max(1, panel.h)
    const k = t.value
    return {
      opacity: noOutline ? k : 1,
      transform: [
        { translateX: (fr.x + fr.w / 2 - (panel.x + panel.w / 2)) * (1 - k) },
        { translateY: (fr.y + fr.h / 2 - (panel.y + panel.h / 2)) * (1 - k) },
        { scaleX: sx + (1 - sx) * k },
        { scaleY: sy + (1 - sy) * k },
      ],
    }
  })
  const greenStyle = useAnimatedStyle(() => {
    const s = (Math.min(fr.w, fr.h) * 0.8) / G0
    const k = t.value
    return {
      transform: [
        { translateX: (fr.x + fr.w / 2 - (gsq.x + G0 / 2)) * (1 - k) },
        { translateY: (fr.y + fr.h / 2 - (gsq.y + G0 / 2)) * (1 - k) },
        { scale: s + (1 - s) * k },
      ],
    }
  })
  const controlsStyle = useAnimatedStyle(() => ({ opacity: interpolate(t.value, [0.7, 1], [0, 1], 'clamp') }))

  return (
    <View
      ref={rootRef}
      collapsable={false}
      style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, zIndex: 30 }}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout
        rootRef.current?.measureInWindow((x, y) => setBox({ w: width, h: height, x, y }))
      }}
    >
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, backgroundColor: P.scrim }, scrimStyle]}>
        <Pressable accessibilityLabel="Close the green" style={{ flex: 1 }} onPress={p.onClose} />
      </Animated.View>
      {box && (
        <>
          <Animated.View style={[{ position: 'absolute', left: panel.x, top: panel.y, width: panel.w, height: panel.h }, panelStyle]}>
            <View style={{ position: 'absolute', left: 3, top: 3, right: -3, bottom: -3, backgroundColor: P.ink, borderRadius: 3 }} />
            <View style={{ flex: 1, backgroundColor: P.raised, borderWidth: 1, borderColor: P.ink, borderRadius: 3 }} />
          </Animated.View>
          {noOutline || !p.green || !p.frame ? (
            <NoOutline panel={panel} style={controlsStyle} loading={!p.loaded} onClose={p.onClose} onStartPinPlacement={p.onStartPinPlacement} />
          ) : (
            <Detail
              {...p}
              green={p.green}
              frame={p.frame}
              panel={panel}
              G0={G0}
              gsq={gsq}
              greenStyle={greenStyle}
              controlsStyle={controlsStyle}
              onBelow={(h) => setBelow((b) => (h > b + 1 ? Math.ceil(h) : b))}
            />
          )}
          {p.ask === 'what' && <WhatsOff holeNumber={p.holeNumber} bottom={insets.bottom} onFix={p.onFix} onReport={p.onReport} />}
          {p.ask === 'when' && <FixWhen holeNumber={p.holeNumber} bottom={insets.bottom} onFix={p.onFix} />}
        </>
      )}
    </View>
  )
}

function NoOutline({
  panel,
  style,
  loading,
  onClose,
  onStartPinPlacement,
}: {
  panel: Rect
  style: AnimatedStyle<ViewStyle>
  loading: boolean
  onClose: () => void
  onStartPinPlacement: () => void
}) {
  return (
    <Animated.View style={[{ position: 'absolute', left: panel.x, top: panel.y, width: panel.w, height: panel.h, padding: 14 }, style]}>
      <Text style={[TYPE.serif, { fontSize: 22, color: P.ink }]}>Green</Text>
      <Text style={[TYPE.body, { fontSize: 15, color: P.ink, marginTop: 10 }]}>
        {loading ? 'Reading the course’s greens…' : 'No green outline for this hole.'}
      </Text>
      <Text style={[TYPE.body, { fontSize: 12, color: P.inkDim, marginTop: 4 }]}>
        Set the pin where you see the flag. Distances and clubs follow it.
      </Text>
      <View style={{ flex: 1 }} />
      <View style={{ flexDirection: 'row' }}>
        <Primary
          label="Set pin on the map"
          onPress={() => {
            onClose()
            onStartPinPlacement()
          }}
        />
      </View>
    </Animated.View>
  )
}

function Detail(
  p: Parameters<typeof GreenDetail>[0] & {
    green: PreparedGreen
    frame: ScreenFrame
    panel: Rect
    G0: number
    gsq: { x: number; y: number }
    greenStyle: AnimatedStyle<ViewStyle>
    controlsStyle: AnimatedStyle<ViewStyle>
    /** The height the read, checks and Done take under the green. */
    onBelow: (h: number) => void
  },
) {
  const { green, frame, panel, G0, gsq } = p
  const heights = useRef({ read: 0, unseen: 0, foot: 0 })
  const measure = (part: 'read' | 'unseen' | 'foot', h: number) => {
    heights.current[part] = h
    const { read, unseen, foot } = heights.current
    if (read && foot) p.onBelow(Math.max(read, unseen) + foot)
  }
  const lidar = typeof green.lidar === 'object' ? green.lidar : null
  const [pin, setPin] = useState<GeoPoint | null>(p.pin)
  const [dragging, setDragging] = useState(false)
  const { onHold } = p
  useEffect(() => {
    if (!dragging) return
    onHold(true)
    // Released, or the view closed mid-drag.
    return () => onHold(false)
  }, [dragging, onHold])
  useEffect(() => setPin(p.pin), [p.pin?.lat, p.pin?.lng])
  const sheet = useMemo(() => (pin ? pinSheet(green.ring, pin, p.approach) : null), [green.ring, pin, p.approach])
  const ff = useMemo(() => (lidar ? falseFront(lidar.grid, lidar.field, p.approach) : null), [lidar, p.approach])

  const sand = green.bunkers.length > 0
  // The view zooms out to take in the bunkers; the pin-sheet bars sit past them.
  const drawn = useMemo(() => withSand(frame, green.bunkers), [frame, green.bunkers])
  // Kept between renders, with flagPin, so a switch's commits skip the pictures already drawn (#1840).
  const layout = useMemo(() => fitGreenWithBars(drawn, G0, G0, sand ? 0.7 : 0.64), [drawn, G0, sand])
  const flagPin = useMemo(() => pin ?? greenMiddle(green.ring), [pin, green.ring])
  const [fx, fy] = frame.to(flagPin)
  const flagPx = [(fx - layout.vx) * layout.s, (fy - layout.vy) * layout.s] as const
  const start = useRef<[number, number]>([0, 0])
  const moved = useRef<GeoPoint | null>(null)
  // Touch moves can outrun the screen: the pin (and its paces) move at most once a frame.
  const frameReq = useRef(0)
  const depth = Math.round((frame.box.y1 - frame.box.y0) / PACE_M)
  // The flag is held while dragging: the picture drops to Plain and the rails show (#1385).
  const shownFor = (mode: GreenMode, held: boolean): GreenMode =>
    greenLayersVisible({ held, view: mode, lidar: lidar != null, paceLines: false }).colour ? mode : 'plain'
  const layers = greenLayersVisible({ held: dragging, view: p.mode, lidar: lidar != null, paceLines: false })
  const shown = shownFor(p.mode, dragging)
  // The pictures on screen (#1829, rules in core switchPictures): the target at
  // full underneath, the one it replaces fading over it. Reduce Motion swaps at
  // once. The latest pictures live in a ref, so a switch decides on them at the
  // tap, before React renders it (#1840); the state follows for the render.
  const reduce = useReducedMotion()
  const [pics, setPics] = useState(() => firstPictures(shown))
  const picsRef = useRef(pics)
  const topRef = useRef<TopOpacity | null>(null)
  const setPictures = (next: GreenPictures<GreenMode>) => {
    if (next === picsRef.current) return
    picsRef.current = next
    setPics(next)
  }
  const fadeEnded = (fadeN: number) => setPictures(endPictures(picsRef.current, fadeN))
  const fadeLive = (fadeN: number) => picsRef.current.top !== null && picsRef.current.fadeN === fadeN
  const switchTo = (to: GreenMode) => {
    const c = picsRef.current
    // Only a top already on screen is read and turned; one not drawn yet is at full.
    const top = c.top && topRef.current?.id === c.top.id ? topRef.current : null
    const { pics: next, turn } = switchPictures(c, to, top ? top.o.value : 1, reduce)
    // A dropped top is turned out too: it is drawn until the commit that removes it.
    // A held top starts its fade out itself once the new bottom is drawn (PictureSlot).
    if (turn && top) {
      if (turn.to === 'hold') top.hold()
      else fadeTop(top, turn.to, turn.fadeN, fadeEnded)
    }
    setPictures(next)
  }
  // Anything else that changes the mode shown (Reduce Motion, a mode loaded
  // from storage) switches after the render; the tap and the flag switch at once.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => switchTo(shown), [shown, reduce])
  // Built after switchTo and shownFor: the gesture callbacks are worklets, which
  // capture what they use when built, so a later const is undefined in them.
  const pan = Gesture.Pan()
    .runOnJS(true)
    .minDistance(0)
    .onBegin(() => {
      start.current = frame.to(flagPin)
      moved.current = null
      switchTo(shownFor(p.mode, true))
      setDragging(true)
    })
    .onUpdate((e) => {
      const q = frame.from([start.current[0] + e.translationX / layout.s, start.current[1] + e.translationY / layout.s])
      moved.current = q
      if (frameReq.current) return
      frameReq.current = requestAnimationFrame(() => {
        frameReq.current = 0
        if (moved.current) setPin(moved.current)
      })
    })
    .onFinalize(() => {
      cancelAnimationFrame(frameReq.current)
      frameReq.current = 0
      switchTo(shownFor(p.mode, false))
      setDragging(false)
      if (moved.current) {
        setPin(moved.current)
        haptic('confirm')
        void p.onSetPin(moved.current)
      }
    })
  const picture = {
    green,
    frame: drawn,
    layout,
    width: G0,
    height: G0,
    pin: flagPin,
    sheet,
    holeNumber: p.holeNumber,
    flagHeight: 30,
    dashed: green.lidar === 'pending',
    rails: layers.rails,
    pinToSand: p.sandPacesOn,
    ball: p.ball,
    ballLabel: p.ball && flagPin ? formatDistance(haversineYards(p.ball.lat, p.ball.lng, flagPin.lat, flagPin.lng), p.unit) : undefined,
  }
  const tilt = lidar?.tilt ?? null
  const ends = tilt ? bothEndsWords(tilt.downhillDeg, tilt.tiltPct, p.approach) : null
  // The shape first; a false front gets its own line rather than hiding it (#1402).
  const shapeWords = lidar?.shape ? shapePhrase(lidar.shape, p.approach, p.unit) : null
  const lines = lidar ? greenReadLines(shapeWords, ff ?? null, p.unit) : []
  const source = greenSourceLine({ ...green, gridSource: lidar ? green.gridSource : null, bunkers: !!sand }, p.unit)
  const noMapState = green.lidar === 'pending' ? 'loading' : 'none'
  const [noMapHead, noMapLine] = outlineOnlyWords(noMapState, green.gridNote ?? null)

  // The read under the green, the checks with it, for `mode`.
  const read = (mode: GreenMode) => (
    <>
      <Text style={[TYPE.serif, { fontSize: 19, color: P.ink }]}>
        {sheet
          ? `Pin ${Math.round(sheet.onPaces)} paces on · ${Math.round(sheet.sidePaces)} from the ${sheet.side} edge`
          : 'Set pin'}
      </Text>
      {!sheet && <Small style={{ marginTop: 2 }}>Drag the flag to where the cup is.</Small>}
      {lidar && tilt && ends ? (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', marginTop: 8, gap: 6 }}>
            {ends !== 'Level' && <Text style={[TYPE.body, { fontSize: 15, color: P.ink }]}>{ends} ·</Text>}
            <TermWord pct={tilt.tiltPct} flipped={p.flipped} onFlip={p.onFlip} />
          </View>
          {lines.map((l) => l && <Small key={l} style={{ marginTop: 3, fontSize: 13 }}>{l}</Small>)}
          <RollSwap swapKey={mode} outMs={180} inMs={180}>
            {mode !== 'plain' ? <PictureKey mode={mode} reliefCm={lidar.contours.reliefCm} unit={p.unit} /> : null}
          </RollSwap>
        </>
      ) : (
        <>
          <Text style={[TYPE.body, { fontSize: 15, color: P.ink, marginTop: 8 }]}>{noMapHead}</Text>
          <Small style={{ marginTop: 3, fontSize: 13 }}>{noMapLine}</Small>
          {greenDataHelpShown(noMapState, green.gridNote ?? null) && (
            <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(GREEN_DATA_URL)} hitSlop={8}>
              <Small style={{ marginTop: 3, fontSize: 13, textDecorationLine: 'underline' }}>{GREEN_DATA_HELP_LINE}</Small>
            </Pressable>
          )}
          {/* Our check hid the heat map: the fix is one button here (#1504). */}
          {green.lidar === 'none' && green.gridNote && !green.mine && (
            <View style={{ flexDirection: 'row', marginTop: 10 }}>
              <Primary label="Redraw the green" sub="about 30 seconds" onPress={() => p.onFix('redraw')} />
            </View>
          )}
        </>
      )}
      <View style={{ marginTop: 12, gap: 8 }}>
        {lidar && mode !== 'plain' && (
          <Check label={`${mode === 'slope' ? 'Slope' : 'Height'} on the map`} on={p.mapOn} onChange={p.onMapOn} />
        )}
        <Check label="Pace lines on the map" on={p.paceOn} onChange={p.onPaceOn} />
        {sand && <Check label="Bunkers on the map" on={p.sandMapOn} onChange={p.onSandMapOn} />}
        {sand && <Check label="Paces to bunkers" on={p.sandPacesOn} onChange={p.onSandPacesOn} />}
      </View>
    </>
  )

  return (
    <>
      <Animated.View style={[{ position: 'absolute', left: panel.x + 14, top: panel.y + 12, width: panel.w - 28 }, p.controlsStyle]}>
        <Text style={[TYPE.serif, { fontSize: 22, color: P.ink }]}>Green · {depth} paces deep</Text>
        <Rocker
          style={{ marginTop: 8 }}
          height={36}
          options={[
            { value: 'plain', label: 'Plain' },
            { value: 'height', label: 'Height', disabled: !lidar },
            { value: 'slope', label: 'Slope', disabled: !lidar },
          ]}
          value={lidar ? p.mode : 'plain'}
          onChange={(m) => {
            if (!m) return
            switchTo(shownFor(m, dragging))
            p.onMode(m)
          }}
        />
      </Animated.View>
      <Animated.View style={[{ position: 'absolute', left: gsq.x, top: gsq.y, width: G0, height: G0 }, p.greenStyle]}>
        {/* LIV-18: a mode switch crossfades the old picture away over the new
            (180 ms); outline, rulers and flag are the same in both, so only
            the data changes. */}
        {[pics.bottom, pics.top].map(
          (pic, i) =>
            pic && (
              <PictureSlot
                key={pic.id}
                id={pic.id}
                fade={i === 0 ? null : pics.topIn ? 'in' : 'out'}
                fadeN={pics.fadeN}
                topRef={topRef}
                live={fadeLive}
                onEnd={fadeEnded}
              >
                <GreenDrawing {...picture} mode={pic.mode} />
              </PictureSlot>
            ),
        )}
        <GestureDetector gesture={pan}>
          <View
            accessibilityLabel="Pin: drag to move"
            collapsable={false}
            hitSlop={8}
            style={{ position: 'absolute', width: 44, height: 44, left: flagPx[0] - 14, top: flagPx[1] - 36 }}
          />
        </GestureDetector>
      </Animated.View>
      <Animated.View
        style={[{ position: 'absolute', left: panel.x + 14, width: panel.w - 28, top: gsq.y + G0 + 6, height: panel.y + panel.h - (gsq.y + G0 + 6) - 12 }, p.controlsStyle]}
      >
        <View onLayout={(e) => measure('read', e.nativeEvent.layout.height)}>{read(p.mode)}</View>
        {/* Slope's read, unseen, so the room under the green is the tallest
            mode's from the start: the first switch to Slope grew the read,
            the green shrank, and both pictures were drawn again at the new
            size, a freeze of a few hundred ms, then a cut (#1851). */}
        {lidar && p.mode !== 'slope' && (
          <View
            pointerEvents="none"
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            style={{ position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 }}
            onLayout={(e) => measure('unseen', e.nativeEvent.layout.height)}
          >
            {read('slope')}
          </View>
        )}
        <View style={{ flex: 1 }} />
        <View onLayout={(e) => measure('foot', e.nativeEvent.layout.height)}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8, gap: 8 }}>
            <Small style={{ fontSize: 10.5, flex: 1 }}>{source}</Small>
            <Pressable accessibilityRole="button" onPress={() => p.onFix('what')} hitSlop={10}>
              <Text style={[TYPE.bodyBold, { fontSize: 14, color: P.forest }]}>Look off? Fix it ›</Text>
            </Pressable>
          </View>
          <View style={{ flexDirection: 'row' }}>
            <Primary label="Done" onPress={p.onClose} />
          </View>
        </View>
      </Animated.View>
    </>
  )
}

/** "Look off?" (#1415): the outline goes to the redraw; the slopes or a rebuilt green are one tap. */
function WhatsOff(p: {
  holeNumber: number
  bottom: number
  onFix: (f: 'when' | null) => void
  onReport: (reason: 'slopes' | 'rebuilt') => void
}) {
  const row = (title: string, sub: string, onPress: () => void) => (
    <Key accessibilityLabel={title} onPress={onPress} stretch faceStyle={{ minHeight: 56, paddingVertical: 6, alignItems: 'flex-start', paddingHorizontal: 14 }}>
      <KeyText>{title}</KeyText>
      <Text style={[TYPE.body, { fontSize: 12.5, color: P.inkDim }]}>{sub}</Text>
    </Key>
  )
  return (
    <View style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, zIndex: 5 }}>
      <Pressable accessibilityLabel="Cancel" style={{ flex: 1, backgroundColor: P.scrim }} onPress={() => p.onFix(null)} />
      <View style={{ backgroundColor: P.raised, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 22, paddingBottom: p.bottom + 24, gap: 12 }}>
        <Text style={[TYPE.serif, { fontSize: 24, color: P.ink }]}>What looks off on hole {p.holeNumber}?</Text>
        {row('The outline', 'Redraw it, now or after the round', () => p.onFix('when'))}
        {row('The slopes', 'They don’t match the green you see', () => p.onReport('slopes'))}
        {row('The green’s been rebuilt', 'New shape or new slopes since the survey', () => p.onReport('rebuilt'))}
        <Pressable accessibilityRole="button" onPress={() => p.onFix(null)} hitSlop={8}>
          <Text style={[TYPE.body, { fontSize: 15, color: P.inkDim, textAlign: 'center' }]}>Cancel</Text>
        </Pressable>
      </View>
    </View>
  )
}

/** "Look off?": fix it after the round (play goes on) or now. Never required. */
function FixWhen({ holeNumber, bottom, onFix }: { holeNumber: number; bottom: number; onFix: (f: 'later' | 'redraw' | null) => void }) {
  return (
    <View style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, zIndex: 5 }}>
      <Pressable accessibilityLabel="Cancel" style={{ flex: 1, backgroundColor: P.scrim }} onPress={() => onFix(null)} />
      <View style={{ backgroundColor: P.raised, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 22, paddingBottom: bottom + 24, gap: 12 }}>
        <Text style={[TYPE.serif, { fontSize: 24, color: P.ink }]}>Fix hole {holeNumber}'s green</Text>
        <Text style={[TYPE.body, { fontSize: 15, color: P.inkDim }]}>Your round keeps going. It waits on this phone's round page until you do it.</Text>
        <View style={{ flexDirection: 'row' }}>
          <Primary label="After the round" sub="1 tap now" onPress={() => onFix('later')} />
        </View>
        <Key accessibilityLabel="Now, about 30 seconds" onPress={() => onFix('redraw')} stretch faceStyle={{ minHeight: 49, paddingVertical: 3 }}>
          <KeyText>Now</KeyText>
          <Text style={[TYPE.body, { fontSize: 12, color: P.inkDim }]}>about 30 seconds</Text>
        </Key>
        <Pressable accessibilityRole="button" onPress={() => onFix(null)} hitSlop={8}>
          <Text style={[TYPE.body, { fontSize: 15, color: P.inkDim, textAlign: 'center' }]}>Cancel</Text>
        </Pressable>
      </View>
    </View>
  )
}

function Small({ children, style }: { children: ReactNode; style?: object }) {
  return <Text style={[TYPE.body, { fontSize: 12, color: P.inkDim }, style]}>{children}</Text>
}

/** The steepness word; a tap flips it to the exact %. */
function TermWord({ pct, flipped, onFlip }: { pct: number; flipped: boolean; onFlip: () => void }) {
  const word = flipped ? `${pct.toFixed(1)}%` : steepnessTerm(pct)
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Slope ${word}. Tap to flip`} onPress={onFlip} hitSlop={10}>
      <View>
        <Text style={[TYPE.bodyBold, { fontSize: 15, color: P.ink }]}>{word}</Text>
        <Svg height={3} width="100%" style={{ position: 'absolute', left: 0, right: 0, bottom: -2 }}>
          <Line x1={1} x2={400} y1={1.5} y2={1.5} stroke={P.ink} strokeWidth={1.4} strokeDasharray="1.5 2.5" strokeLinecap="round" />
        </Svg>
      </View>
    </Pressable>
  )
}

function Check({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      onPress={() => {
        haptic(on ? 'toggleOff' : 'toggleOn')
        onChange(!on)
      }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 30 }}
    >
      <View style={{ width: 22, height: 22, borderWidth: 1, borderColor: P.ink, borderRadius: 2, backgroundColor: on ? P.well : P.raised, alignItems: 'center', justifyContent: 'center' }}>
        {on && (
          <Svg width={14} height={14}>
            <Polyline points="2,7 6,11 12,3" fill="none" stroke={P.ink} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        )}
      </View>
      <Text style={[TYPE.body, { fontSize: 14, color: P.ink }]}>{label}</Text>
    </Pressable>
  )
}

// The key for the picture (#1535 follow-up): Slope is stepped, one band per
// steepness word on the same 1 % edges as the readout above (core slopeKey);
// Height runs low to high over this green's own relief. Measurements only.
function PictureKey({ mode, reliefCm, unit }: { mode: GreenMode; reliefCm: number; unit: DistanceUnit }) {
  if (mode === 'slope') {
    return (
      <View
        style={{ marginTop: 10, flexDirection: 'row', borderWidth: 1, borderColor: P.ink, height: 18 }}
        accessible
        accessibilityLabel="Slope key: Flat under 1 percent, Gentle 1 to 2, Moderate 2 to 3, Steep 3 to 4, Severe 4 and up"
      >
        {slopeKey(SLOPE_FULL_PCT).map((b, i) => (
          <View
            key={b.label}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: keyColor('slope', b.t), borderLeftWidth: i ? StyleSheet.hairlineWidth : 0, borderColor: P.ink }}
          >
            <Text style={[TYPE.body, { fontSize: 10.5, color: b.t >= 0.5 ? '#F2EEE5' : P.ink }]}>{b.label}%</Text>
          </View>
        ))}
      </View>
    )
  }
  const stops = [0, 0.2, 0.4, 0.6, 0.8, 1]
  return (
    <View style={{ marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }} accessible accessibilityLabel={`Height key: low to ${greenHeightWords(reliefCm, unit)} higher`}>
      <Small style={{ fontSize: 11 }}>Low</Small>
      <Svg width={140} height={10}>
        <Defs>
          <LinearGradient id="greenHeightKey" x1="0" y1="0" x2="1" y2="0">
            {stops.map((s) => <Stop key={s} offset={s} stopColor={keyColor('height', s)} />)}
          </LinearGradient>
        </Defs>
        <SvgRect x={0.5} y={0.5} width={139} height={9} fill="url(#greenHeightKey)" stroke={P.ink} strokeWidth={1} />
      </Svg>
      <Small style={{ fontSize: 11 }}>+{greenHeightWords(reliefCm, unit)}</Small>
    </View>
  )
}

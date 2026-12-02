// The launch morph: one green, one frame. The aerial photo (Mapbox Static
// Images, the map's own imagery, fetched live and never kept) is centred on
// the green's middle and turned to the drawing's bearing; our outline is the
// ring through that same frame, so the two can't drift. Photo -> outline
// traces on -> photo fades to paper -> slope sweeps in front to back -> pin
// and bunkers settle. ~3.6 s, once. Reduced motion, or no photo (no signal):
// the finished drawing at once.
import { useEffect, useMemo, useState } from 'react'
import { Image, Text, View } from 'react-native'
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated'
import Svg, { Path } from 'react-native-svg'
import { greenMiddle } from '@oga/core'
import { TYPE } from '../../lib/typography'
import { FONT_CAP, P } from '../paper/tokens'
import { HeroDrawing, heroGreen, heroLayout, type Hero } from './heroGreen'

const APath = Animated.createAnimatedComponent(Path)
const TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN ?? ''
const ZOOM = 19
/** Mapbox (512 px tiles) metres per logical pixel at the equator, zoom 0. */
const MPP0 = 78271.517
/** Past this the photo is skipped and the drawing shows finished. */
const PHOTO_WAIT_MS = 4000
const r3 = (n: number) => Math.round(n * 1000) / 1000

/** Phase timings, ms. */
const T = { inDur: 320, trace: 450, traceDur: 900, fade: 1250, fadeDur: 500, sweep: 1650, sweepDur: 1300, settle: 3000, settleDur: 450 }
export const MORPH_MS = T.settle + 200

/**
 * The photo as a data URI, read into memory only: no file, no image cache on
 * disk. Rejects on no signal, a bad answer or a slow one.
 */
async function fetchPhoto(url: string): Promise<string> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), PHOTO_WAIT_MS)
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { 'Cache-Control': 'no-store' } })
    if (!res.ok) throw new Error(`photo ${res.status}`)
    const blob = await res.blob()
    return await new Promise<string>((resolve, reject) => {
      const fr = new FileReader()
      fr.onload = () => resolve(String(fr.result))
      fr.onerror = () => reject(new Error('photo read'))
      fr.readAsDataURL(blob)
    })
  } finally {
    clearTimeout(timer)
  }
}

function photoBox(h: Hero, width: number, height: number, s: number, vx: number, vy: number) {
  const mid = greenMiddle(h.green.ring)
  const mpp = (MPP0 * Math.cos((mid.lat * Math.PI) / 180)) / 2 ** ZOOM
  const halfM = Math.max(Math.abs(vx), Math.abs(vx + width / s), Math.abs(vy), Math.abs(vy + height / s))
  const px = Math.min(1280, Math.ceil((2 * halfM) / mpp))
  const sideM = px * mpp
  return {
    url: `https://api.mapbox.com/styles/v1/mapbox/satellite-v9/static/${mid.lng.toFixed(7)},${mid.lat.toFixed(7)},${ZOOM},${h.approach}/${px}x${px}@2x?attribution=false&logo=false&access_token=${TOKEN}`,
    left: (-sideM / 2 - vx) * s,
    top: (-sideM / 2 - vy) * s,
    size: sideM * s,
  }
}

/** `onSettle(ms)`: the finished drawing is in `ms` from now (0 when it shows at once). */
export function MorphGreen({ width, height, onSettle }: { width: number; height: number; onSettle?: (ms: number) => void }) {
  const h = heroGreen()
  const geo = useMemo(() => {
    if (!h) return null
    const layout = heroLayout(h, width, height, h.bunkers.length ? 0.7 : 0.64)
    const outline = `M${h.frame.ring.map(([x, y]) => `${r3(x)} ${r3(y)}`).join(' L')} Z`
    let len = 0
    h.frame.ring.forEach((p, i) => {
      const q = h.frame.ring[(i + 1) % h.frame.ring.length]!
      len += Math.hypot(q[0] - p[0], q[1] - p[1])
    })
    return { layout, outline, len, photo: photoBox(h, width, height, layout.s, layout.vx, layout.vy) }
  }, [h, width, height])

  const reduce = useReducedMotion()
  // null = still fetching; false = skipped (no signal, slow, or an error).
  const [photo, setPhoto] = useState<string | false | null>(reduce ? false : null)
  useEffect(() => {
    if (reduce || !geo) return
    let live = true
    fetchPhoto(geo.photo.url).then(
      (uri) => live && setPhoto(uri),
      () => live && setPhoto(false),
    )
    return () => {
      live = false
    }
  }, [geo, reduce])

  const trace = useSharedValue(0)
  const photoO = useSharedValue(1)
  const photoIn = useSharedValue(0)
  const sweep = useSharedValue(0)
  const settle = useSharedValue(0)
  const [photoShown, setPhotoShown] = useState(false)
  useEffect(() => {
    if (photo === false) onSettle?.(0)
  }, [photo, onSettle])
  useEffect(() => {
    if (!photoShown) return
    onSettle?.(MORPH_MS)
    const e = Easing.inOut(Easing.cubic)
    // Entrance: from 0.97 and transparent, never from a point.
    photoIn.value = withTiming(1, { duration: T.inDur, easing: Easing.out(Easing.cubic) })
    trace.value = withDelay(T.trace, withTiming(1, { duration: T.traceDur, easing: e }))
    photoO.value = withDelay(T.fade, withTiming(0, { duration: T.fadeDur, easing: Easing.out(Easing.quad) }))
    sweep.value = withDelay(T.sweep, withTiming(1, { duration: T.sweepDur, easing: e }))
    settle.value = withDelay(T.settle, withTiming(1, { duration: T.settleDur, easing: Easing.out(Easing.cubic) }))
  }, [photoShown, trace, photoO, photoIn, sweep, settle, onSettle])

  const traceProps = useAnimatedProps(() => ({ strokeDashoffset: (1 - trace.value) * (geo?.len ?? 0) }))
  const photoStyle = useAnimatedStyle(() => ({ opacity: photoO.value * photoIn.value, transform: [{ scale: 0.97 + 0.03 * photoIn.value }] }))
  // Front to back = bottom to top (the player's line runs up the screen).
  // Transform-only clip: the window slides up as its content slides down.
  const sweepOuter = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - sweep.value) * height }] }))
  const sweepInner = useAnimatedStyle(() => ({ transform: [{ translateY: -(1 - sweep.value) * height }] }))
  const settleStyle = useAnimatedStyle(() => ({ opacity: settle.value }))
  // The trace stays hidden until the photo is in: Android paints the first frame before animatedProps apply.
  const traceShown = useAnimatedStyle(() => ({ opacity: photoIn.value }))

  if (!h || !geo) return <View style={{ width, height }} />
  const { layout, outline, len } = geo
  const full = <HeroDrawing h={h} layout={layout} width={width} height={height} mode="slope" />
  if (photo === false) return <View style={{ width, height }}>{full}</View>
  if (photo === null) return <View style={{ width, height }} />
  return (
    <View style={{ width, height, overflow: 'hidden' }}>
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width, height }, photoStyle]}>
        <Image
          source={{ uri: photo }}
          onLoad={() => setPhotoShown(true)}
          onError={() => setPhoto(false)}
          style={{ position: 'absolute', left: geo.photo.left, top: geo.photo.top, width: geo.photo.size, height: geo.photo.size }}
        />
      </Animated.View>
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width, height, overflow: 'hidden' }, sweepOuter]}>
        <Animated.View style={sweepInner}>
          <HeroDrawing h={h} layout={layout} width={width} height={height} mode="slope" pin={false} sand={false} />
        </Animated.View>
      </Animated.View>
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0 }, traceShown]}>
        <Svg width={width} height={height} viewBox={`${r3(layout.vx)} ${r3(layout.vy)} ${r3(width / layout.s)} ${r3(height / layout.s)}`}>
          <APath
            d={outline}
            fill="none"
            stroke={P.ink}
            strokeWidth={1.6 / layout.s}
            strokeLinejoin="round"
            strokeDasharray={`${r3(len)} ${r3(len)}`}
            animatedProps={traceProps}
          />
        </Svg>
      </Animated.View>
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0 }, settleStyle]}>{full}</Animated.View>
      <Animated.View style={[{ position: 'absolute', right: 2, bottom: 0 }, photoStyle]}>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.raised, fontSize: 9, textShadowColor: 'rgba(0,0,0,.6)', textShadowRadius: 2 }]}>
          © Mapbox © Maxar
        </Text>
      </Animated.View>
    </View>
  )
}

/** The Home fallback card's green: plain, then its slope wiping in from the front edge. Reduced motion: slope at once. */
export function SweepGreen({ width, height, delay = 600, duration = 1600 }: { width: number; height: number; delay?: number; duration?: number }) {
  const h = heroGreen()
  const reduce = useReducedMotion()
  const t = useSharedValue(reduce ? 1 : 0)
  useEffect(() => {
    if (reduce) return
    t.value = withDelay(delay, withTiming(1, { duration, easing: Easing.inOut(Easing.cubic) }))
  }, [delay, duration, reduce, t])
  const outer = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - t.value) * height }] }))
  const inner = useAnimatedStyle(() => ({ transform: [{ translateY: -(1 - t.value) * height }] }))
  const layout = useMemo(() => (h ? heroLayout(h, width, height, 0.8) : null), [h, width, height])
  if (!h || !layout) return <View style={{ width, height }} />
  return (
    <View style={{ width, height, overflow: 'hidden' }}>
      <HeroDrawing h={h} layout={layout} width={width} height={height} mode="plain" pin={false} />
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width, height, overflow: 'hidden' }, outer]}>
        <Animated.View style={inner}>
          <HeroDrawing h={h} layout={layout} width={width} height={height} mode="slope" pin={false} />
        </Animated.View>
      </Animated.View>
    </View>
  )
}

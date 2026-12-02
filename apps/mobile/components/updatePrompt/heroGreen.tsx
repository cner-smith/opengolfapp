// The one green the update prompt shows (Lake Hefner North, hole 3), bundled
// as data we made: our outline, our lidar grid, its softened OSM bunkers, the
// pin and the tee. Bundled so the launch screen never depends on prod
// green_maps (empty until the 2.0 load) or on signal. Drawn with the app's
// own green drawing, so it looks as it does in 2.0.
import { useMemo } from 'react'
import { View } from 'react-native'
import Svg, { G, Path } from 'react-native-svg'
import { decodeOutline, greenApproach, pinSheet, type GeoPoint, type PinSheet } from '@oga/core'
import { P } from '../paper/tokens'
import { fitGreen, GreenDrawing, screenFrame, type GreenLayout, type GreenMode, type ScreenFrame } from '../round/green/GreenDrawing'
import { prepareLidar, type PreparedGreen } from '../round/green/greenData'

const DATA = require('../../assets/update-prompt/hefner-3.json') as {
  course: string
  hole: number
  outline: string
  grid: string
  grid_lng0: number
  grid_lat0: number
  grid_source: string
  bunkers: string[]
  tee: GeoPoint
  pin: GeoPoint
}

export const HERO = { course: DATA.course, hole: DATA.hole }
/** 2.0's greenside sand (#457). */
const SAND = '#EADCB8'
const r3 = (n: number) => Math.round(n * 1000) / 1000

export interface Hero {
  green: PreparedGreen
  bunkers: GeoPoint[][]
  frame: ScreenFrame
  approach: number
  pin: GeoPoint
  sheet: PinSheet | null
  /** The pin line, as the 2.0 green view writes it. */
  pinLine: string | null
}

let hero: Hero | null | undefined
/** Decoded and pictured once per app run (the pictures are cache files). */
export function heroGreen(): Hero | null {
  if (hero !== undefined) return hero
  hero = null
  const ring = decodeOutline(DATA.outline)
  if (!ring) return hero
  const { lidar } = prepareLidar('update-prompt-hero', { grid: DATA.grid, grid_lng0: DATA.grid_lng0, grid_lat0: DATA.grid_lat0 }, ring, null)
  const approach = Math.round(greenApproach(ring, [DATA.tee]) ?? 0)
  const sheet = pinSheet(ring, DATA.pin, approach)
  hero = {
    green: { ring, ours: ring, mine: false, outlineSource: 'model', gridSource: DATA.grid_source, gridNote: null, lidar },
    bunkers: DATA.bunkers.map((b) => decodeOutline(b)).filter((b): b is GeoPoint[] => !!b),
    frame: screenFrame(ring, approach),
    approach,
    pin: DATA.pin,
    sheet,
    pinLine: sheet ? `Pin ${Math.round(sheet.onPaces)} paces on · ${Math.round(sheet.sidePaces)} from the ${sheet.side} edge` : null,
  }
  return hero
}

export function heroLayout(h: Hero, width: number, height: number, fit: number): GreenLayout {
  return fitGreen(h.frame, width, height, fit)
}

/** The bunkers under the green, in the drawing's metre space. 2.0 draws them so (no stipple here). */
export function HeroSand({ h, layout, width, height }: { h: Hero; layout: GreenLayout; width: number; height: number }) {
  const { s, vx, vy } = layout
  const paths = useMemo(() => h.bunkers.map((b) => `M${b.map((g) => h.frame.to(g).map(r3).join(' ')).join(' L')} Z`), [h])
  if (!paths.length) return null
  return (
    <Svg width={width} height={height} viewBox={`${r3(vx)} ${r3(vy)} ${r3(width / s)} ${r3(height / s)}`} style={{ position: 'absolute', left: 0, top: 0 }}>
      <G>
        {paths.map((d, i) => (
          <Path key={i} d={d} fill={SAND} stroke={P.ink} strokeOpacity={0.75} strokeWidth={1 / s} strokeLinejoin="round" />
        ))}
      </G>
    </Svg>
  )
}

/** The hero green drawn whole: sand, then the green in `mode`, with or without the pin and its margin bars. */
export function HeroDrawing({
  h,
  layout,
  width,
  height,
  mode,
  pin = true,
  bars = true,
  sand = true,
  flagHeight = 30,
}: {
  h: Hero
  layout: GreenLayout
  width: number
  height: number
  mode: GreenMode
  pin?: boolean
  bars?: boolean
  sand?: boolean
  flagHeight?: number
}) {
  return (
    <View style={{ width, height }} pointerEvents="none">
      {sand && <HeroSand h={h} layout={layout} width={width} height={height} />}
      <View style={{ position: 'absolute', left: 0, top: 0 }}>
        <GreenDrawing
          green={h.green}
          frame={h.frame}
          layout={layout}
          width={width}
          height={height}
          mode={mode}
          pin={pin ? h.pin : null}
          sheet={pin && bars ? h.sheet : null}
          holeNumber={HERO.hole}
          flagHeight={flagHeight}
        />
      </View>
    </View>
  )
}

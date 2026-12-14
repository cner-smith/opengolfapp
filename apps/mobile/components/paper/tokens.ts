import { PixelRatio } from 'react-native'

// #611 "paper" system (LOCKED-SPEC §0–§1). Square (radius 3), hard ink
// ledges under everything pressable, grain on opaque paper, translucent
// "glass" only on the two map plates. The keys over the live map are a
// fainter glass (#1468, MAP_KEY).
export const P = {
  chrome: '#F2EEE5',
  raised: '#FBF8F1',
  glass: 'rgba(251,248,241,0.68)',
  well: '#E4DCCA',
  ink: '#1C211C',
  inkDim: '#5C6356',
  ink85: 'rgba(28,33,28,.85)',
  ink45: 'rgba(28,33,28,.45)',
  ink35: 'rgba(28,33,28,.35)',
  /** Pencil graphite: golf marks, ticks and the handwritten scorecard figures. */
  graphite: '#353430',
  line: '#D9D2BF',
  lineStrong: '#9F9580',
  forest: '#1F3D2C',
  forestEdge: '#0C1A12',
  forestPressed: '#183224',
  /** Forest lifted for contrast on the ink (3.3:1, large text): the monogram's period. */
  forestOnInk: '#4F7A5E',
  brass: '#C9A24E',
  brassEdge: '#7A5F24',
  warn: '#A66A1F',
  neg: '#A33A2A',
  negEdge: '#6E2418',
  scrim: 'rgba(28,33,28,.48)',
  tagShadow: 'rgba(28,33,28,.55)',
  shade: 'rgba(28,33,28,.28)',
} as const

// The live map's keys (#1468): a half see-through face, a hairline ink-45
// border and a thin ink strip for the ledge, so the map shows through them.
// A latched key goes back to full ink.
export const MAP_KEY = {
  face: 'rgba(251,248,241,0.5)',
  pressed: 'rgba(228,220,202,0.6)',
  edge: P.ink45,
  ledge: 1.5,
} as const

export const R = 3
export const LEDGE = 3
export const MARGIN = 12
export const GAP = 8

// Large-text cap for the fixed-size paper chrome (#808). React 19 ignores
// Text.defaultProps on function components, so each Text carries it.
export const FONT_CAP = 1.3

// Over the live map the chrome caps lower still (LIV-01): one-line labels
// shrink to fit (down to 0.85) rather than clip.
export const MAP_FONT_CAP = 1.15

/** A lineHeight that grows with the system font scale up to `cap`, as the
 *  glyphs beside a maxFontSizeMultiplier={cap} do: a fixed lineHeight let
 *  large text outgrow its line box and clip (LIV-01). */
export function scaledLine(size: number, ratio: number, cap: number = FONT_CAP): number {
  return Math.round(size * ratio * Math.min(PixelRatio.getFontScale(), cap))
}

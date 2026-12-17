import { useState, type ReactNode } from 'react'
import { expectedStrokesCaption } from '@oga/core'
import { Text, View } from 'react-native'
import Svg, { Text as SvgText } from 'react-native-svg'
import { FONT, TYPE } from '../../lib/typography'
import { P } from './tokens'
import { RollSwap } from './RollSwap'

// Glyph ascents / em of the BUNDLED fonts (canvas actualBoundingBoxAscent on
// assets/fonts).
const DIGIT_ASC = 0.66
const DEC_ASC = 0.65
const MONO_ASC = 0.69
const CAP_ASC = 0.69

const S = 54
const DS = 17
const US = 13
const CS = 11
const LS = -1.5
const numStyle = [TYPE.serif, { position: 'absolute' as const, left: 0, top: 0, fontSize: S, letterSpacing: LS, color: P.ink }]

// Measurements kept across mounts. A RollSwap turn's leaving copy, and a hero
// that comes back after a "—", mount a fresh HeroNumber: unmeasured, it drew
// nothing and stood 42 tall for the frames before onTextLayout, so a hole turn
// went blank and the row (and the Card key) jumped up (LIV-08). The baseline
// is the same for every number (fixed size, no font scaling); widths are per
// digit string. Both hold for this one size S in FONT.serif only: a hero at
// another size or face needs its own cache.
let lastBase: number | null = null
const widths = new Map<string, number>()

// F5g "flush rectangle" hero (§3.1): the number and its [.4 / unit / caption]
// column form one box — column top on the digit top, caption baseline on the
// digit baseline. The number is RN <Text>, measured on device (react-native-svg
// renders Fraunces wider than its metrics on Android, so an SVG number can't be
// trusted to advance where computed); the column is SVG text at baselines
// computed from that measured line.
function HeroNumber({ value, unit }: { value: string; unit: string }) {
  const [whole = '', dec] = value.split('.')
  const [m, setM] = useState<{ w: number; base: number } | null>(() => {
    const w = widths.get(whole)
    return w != null && lastBase != null ? { w, base: lastBase } : null
  })
  const top = m ? m.base - DIGIT_ASC * S : 0
  const decY = top + DEC_ASC * DS
  const capY = m?.base ?? 0
  const unitY =
    dec !== undefined
      ? decY + (capY - CAP_ASC * CS - decY - MONO_ASC * US) / 2 + MONO_ASC * US
      : top + MONO_ASC * US
  const x0 = (m?.w ?? 0) + 5
  const w = Math.max(152, Math.ceil(x0 + 56))
  return (
    // A wide 3-digit number pushes the column past 152 ("to the pi"), so the
    // box grows to the measured number + the caption.
    <View style={{ width: w, height: m ? Math.ceil(m.base + 3) : lastBase != null ? Math.ceil(lastBase + 3) : 42, opacity: m ? 1 : 0 }}>
      <Text
        allowFontScaling={false}
        onTextLayout={(e) => {
          const l = e.nativeEvent.lines[0]
          if (!l) return
          lastBase = l.y + l.ascender
          widths.set(whole, l.width)
          setM({ w: l.width, base: lastBase })
        }}
        style={[numStyle, { opacity: 0 }]}
      >
        {whole}
      </Text>
      {/* Android clips an italic glyph at its text layout's edge (shaved the
          top of a trailing 8; paddingRight doesn't help). The trailing space
          widens the drawn layout; the invisible copy above measures x0 without it. */}
      <Text allowFontScaling={false} style={numStyle}>
        {`${whole} `}
      </Text>
      {m && (
        <Svg width={w} height={Math.ceil(m.base + 3)} style={{ position: 'absolute', left: 0, top: 0 }}>
          {dec !== undefined && (
            <SvgText x={x0} y={decY} fill={P.ink} fontFamily={FONT.serifItalic} fontSize={DS}>
              {`.${dec}`}
            </SvgText>
          )}
          <SvgText x={x0} y={unitY} fill={P.ink} fontFamily={FONT.mono} fontSize={US}>
            {unit}
          </SvgText>
          <SvgText x={x0} y={capY} fill={P.ink} fontFamily={FONT.body} fontSize={CS}>
            to the pin
          </SvgText>
        </Svg>
      )}
    </View>
  )
}

// Hero row shared by the live header (§3) and the past-round hole block
// (§19.2): distance to the pin, expected strokes, and an optional trailing
// slot (the live Card key / the past round's hole result).
export function HeroRow({
  distance,
  expected,
  handicap,
  trailing,
  emptyLabel = 'no pin\nset yet',
  rollKey = 0,
}: {
  /** Already converted + formatted, e.g. { value: '156.4', unit: 'yd' }; null = no distance. */
  distance: { value: string; unit: string } | null
  expected: number | null
  /** The handicap index `expected` was computed for; null = none set (DEFAULT_HANDICAP). */
  handicap: number | null
  trailing?: ReactNode
  /** Beside the "—" when there's no distance: why (no pin / no ball). */
  emptyLabel?: string
  /** LIV-08: changes only on a discrete event (a Mark, a hole change, a picked
   *  shot); the numbers roll over then and update in place otherwise, so GPS
   *  jitter never moves them. */
  rollKey?: string | number
}) {
  const long = (distance?.value.split('.')[0]?.length ?? 0) >= 4
  const { caption, label } = expectedStrokesCaption(handicap, expected)
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'flex-end', minHeight: 58, paddingHorizontal: 12, paddingBottom: 8 }}
    >
      <View
        style={{ minWidth: 152, flexDirection: 'row', alignItems: 'flex-end', gap: 6 }}
        accessible
        accessibilityLabel={distance ? `${distance.value} ${distance.unit} to the pin` : emptyLabel.replace('\n', ' ')}
      >
        <RollSwap swapKey={rollKey} dy={10} outMs={220} inMs={220}>
        {distance ? (
          <HeroNumber value={distance.value} unit={distance.unit} />
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6 }}>
            <Text
              allowFontScaling={false}
              style={[TYPE.serif, { fontSize: S, lineHeight: S * 0.9, letterSpacing: LS, color: P.ink35 }]}
            >
              —
            </Text>
            <Text allowFontScaling={false} style={[TYPE.body, { fontSize: 12, lineHeight: 15, color: P.ink, paddingBottom: 4 }]}>
              {emptyLabel}
            </Text>
          </View>
        )}
        </RollSwap>
      </View>
      {/* Never flattened (#1836): without expected strokes (a hole change,
          until the pin loads) it has no label, so Fabric flattened it and
          rebuilt it a commit later, while RollSwap moved its children. On
          Android the native view went missing ("Unable to find viewState")
          and the app crashed.
          "to hole out" sits on the hero's baseline, as "to the pin" does: the
          hero box ends 3.2 below its baseline, the caption's lineHeight-15 line
          4.2 below its own, hence the -1. The value's lineHeight 20 (its digits
          need 15) brings its top near the digit top. */}
      <View
        collapsable={false}
        style={{ flex: 1, minWidth: 0, paddingLeft: 8, paddingRight: 8, marginBottom: -1 }}
        accessible={label != null}
        accessibilityLabel={label ?? undefined}
      >
        <RollSwap swapKey={rollKey} dy={10} outMs={220} inMs={220}>
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            style={[TYPE.serif, { fontSize: 22, lineHeight: 20, color: expected == null ? P.ink35 : P.ink }]}
          >
            {expected == null ? '—' : expected.toFixed(1)}
            {/* Beside a 4-digit hero the column is too narrow for the word. */}
            {expected != null && !long && <Text style={[TYPE.body, { fontSize: 12 }]}> strokes</Text>}
          </Text>
        </RollSwap>
        {/* A 4-digit hero (ball far off the hole) squeezes this column: shrink the
            caption to keep its two lines. The fixed lineHeight blocks Android's
            shrink, so it's dropped only then — 3 digits keep the tuned baseline. */}
        <Text
          allowFontScaling={false}
          numberOfLines={long ? 2 : undefined}
          adjustsFontSizeToFit={long}
          minimumFontScale={0.75}
          style={[TYPE.body, { fontSize: 12, color: P.ink }, !long && { lineHeight: 15 }]}
        >
          {caption}
        </Text>
      </View>
      {trailing}
    </View>
  )
}

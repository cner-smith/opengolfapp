// The Home card that comes back every few days until the player updates.
// It takes turns: C (your course, drawn), D (scorecard), E (postcard); C
// falls back to the sweep card when the player has no course with green maps.
import { Text, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import type { UpdateCardKind } from '@oga/core'
import { PaperTile } from '../paper/Section'
import { FONT_CAP, P } from '../paper/tokens'
import { TYPE } from '../../lib/typography'
import { CardActions } from './shared'
import { GreenThumb, type MappedCourse } from './courseGreens'
import { SweepGreen } from './MorphGreen'
import { HERO, HeroDrawing, heroGreen, heroLayout } from './heroGreen'

export function UpdateCard({ kind, course, onLater }: { kind: UpdateCardKind; course: MappedCourse | null | undefined; onLater: () => void }) {
  if (kind === 'course' && course) return <CourseCard course={course} onLater={onLater} />
  if (kind === 'scorecard') return <ScoreCard onLater={onLater} />
  if (kind === 'postcard') return <PostCard onLater={onLater} />
  return <SweepCard onLater={onLater} />
}

const Title = ({ children, size = 19 }: { children: React.ReactNode; size?: number }) => (
  <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: size, lineHeight: size + 5 }]}>{children}</Text>
)
const Line = ({ children }: { children: React.ReactNode }) => (
  <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13, lineHeight: 18, marginTop: 3 }]}>{children}</Text>
)

// The fallback: the hero green fills in each time Home comes into view.
function SweepCard({ onLater }: { onLater: () => void }) {
  return (
    <PaperTile style={{ marginBottom: 22 }} innerStyle={{ padding: 0, flexDirection: 'row', overflow: 'hidden' }}>
      <View style={{ width: 118, backgroundColor: P.raised, justifyContent: 'center', borderRightWidth: 1, borderColor: P.line }}>
        <SweepGreen width={118} height={118} />
      </View>
      <View style={{ flex: 1, padding: 14, paddingBottom: 6 }}>
        <Title>See the slope before you putt.</Title>
        <Line>The green's high side, low side and the pin in paces, in 2.0.</Line>
        <CardActions onLater={onLater} />
      </View>
    </PaperTile>
  )
}

// C: the front nine's greens of the player's course, in a row.
function CourseCard({ course, onLater }: { course: MappedCourse; onLater: () => void }) {
  const nine = course.holes.slice(0, 9)
  return (
    <PaperTile style={{ marginBottom: 22 }}>
      <Title>Your greens at {course.name} are drawn in 2.0.</Title>
      <Line>
        Slope, height and pin paces on {course.holes.filter((h) => h.slope).length} of its {course.holeCount} greens.
      </Line>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 10, marginHorizontal: -4 }}>
        {nine.map((h) => (
          <View key={h.number} style={{ alignItems: 'center' }}>
            <GreenThumb hole={h} size={34} />
            <Text style={[TYPE.serif, { color: P.inkDim, fontSize: 11, marginTop: -2 }]}>{h.number}</Text>
          </View>
        ))}
      </View>
      <CardActions onLater={onLater} />
    </PaperTile>
  )
}

/** A pencil circle (birdie-style, loose, its ends overlapping) with a tick in it; each leans a little differently. */
function PencilTick({ size = 22, seed = 0 }: { size?: number; seed?: number }) {
  const lean = [-8, 5, -3, 9, -6, 2][seed % 6]
  return (
    <Svg width={size} height={size} viewBox="0 0 26 26" style={{ transform: [{ rotate: `${lean}deg` }] }}>
      <Path d="M15.5 3.2 C21.4 4.4 24 9.6 23 15 C21.8 20.8 16.4 23.8 11.2 22.9 C5.6 21.9 2.4 17 3.2 11.6 C4 6.6 8.2 3 13.4 3.1 C15 3.2 16.8 3.8 18 4.6" stroke={P.forest} strokeWidth={1.3} fill="none" strokeLinecap="round" />
      <Path d="M8.4 13.8 C9.6 14.8 10.6 16 11.4 17.2 C13.2 13.6 15.4 10.6 18.6 8" stroke={P.graphite} strokeWidth={1.7} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  )
}

// D: the scorecard: what's new, each item pencilled in.
const NEW_ITEMS = ['Slope maps', 'Pin in paces', 'Bunkers', 'Live wind', 'Dims and wakes', 'Step counter']
function ScoreCard({ onLater }: { onLater: () => void }) {
  return (
    <PaperTile style={{ marginBottom: 22 }}>
      <Title>New on your card in 2.0</Title>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 8, borderTopWidth: 1, borderColor: P.ink }}>
        {NEW_ITEMS.map((label, i) => (
          <View key={label} style={{ width: '50%', flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 7, borderBottomWidth: 1, borderColor: P.line, paddingRight: 6 }}>
            <PencilTick seed={i} />
            <Text maxFontSizeMultiplier={FONT_CAP} style={[i === 0 ? TYPE.bodyBold : TYPE.body, { color: P.ink, fontSize: 14 }]}>{label}</Text>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 7 }}>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 14 }]}>Price</Text>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.hand, { color: P.graphite, fontSize: 17 }]}>still free</Text>
      </View>
      <CardActions onLater={onLater} />
    </PaperTile>
  )
}

/** A stamp with the hero green on it, turned the way the launch screen draws it. */
function Stamp({ size = 52 }: { size?: number }) {
  const h = heroGreen()
  const w = size - 8
  const hh = size * 1.18 - 8
  return (
    <View style={{ width: size, height: size * 1.18, padding: 3, backgroundColor: P.raised, borderWidth: 1.5, borderColor: P.lineStrong, borderStyle: 'dashed' }}>
      <View style={{ flex: 1, backgroundColor: '#E3E8D6', borderWidth: 1, borderColor: P.forest, overflow: 'hidden' }}>
        {h && <HeroDrawing h={h} layout={heroLayout(h, w, hh, 1.1)} width={w} height={hh} mode="slope" bars={false} flagHeight={14} />}
        <Text style={[TYPE.serif, { position: 'absolute', bottom: 1, right: 4, color: P.ink, fontSize: size * 0.24 }]}>2.0</Text>
      </View>
    </View>
  )
}

// E: a pencilled note with a stamp, from the hero green's course.
function PostCard({ onLater }: { onLater: () => void }) {
  return (
    <PaperTile style={{ marginBottom: 22 }}>
      <View style={{ flexDirection: 'row', gap: 14 }}>
        <View style={{ flex: 1 }}>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.hand, { color: P.graphite, fontSize: 18, lineHeight: 24 }]}>
            Every green at {HERO.course} is drawn in 2.0, high side to low. Wish you were here.
          </Text>
        </View>
        <View style={{ transform: [{ rotate: '4deg' }], marginTop: 2 }}>
          <Stamp />
        </View>
      </View>
      <CardActions onLater={onLater} />
    </PaperTile>
  )
}

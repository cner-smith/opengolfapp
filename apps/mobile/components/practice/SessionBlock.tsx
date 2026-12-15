import { useEffect, useState } from 'react'
import { Text, View, type TextLayoutLine } from 'react-native'
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import Svg, { Path } from 'react-native-svg'
import { pencilUnderline, type BlockType, type StoredBlock, type StoredSession } from '@oga/core'
import { PressableTouch } from '../ui/PressableTouch'
import { BLOCK_TYPE_LABEL, FACILITY_LABEL, MODE_COLOR, renderInstructions } from './drillDisplay'
import { OpenMark, Reveal } from './OpenMark'
import { haptic } from '../../lib/haptics'
import { useOnChange } from '../../hooks/useOnChange'
import { PencilDraw } from '../paper/PencilDraw'
import { TYPE } from '../../lib/typography'
import { PaperTile } from '../paper/Section'
import { FONT_CAP, P } from '../paper/tokens'
import type { DrillCard as DrillRow } from '../../hooks/usePracticePlan'

// A plan's session card and its drill rows, out of practice.tsx for the
// 1000-line cap.

const INK = P.ink
const INK_DIM = P.inkDim
const INK_MUTE = '#8A8B7E'
const LINE = P.line
const ACCENT = P.forest
const CREAM = P.chrome

const META: import('react-native').TextStyle = { ...TYPE.body, color: INK_DIM, fontSize: 12 }

const MODE_ORDER: BlockType[] = ['warmup', 'blocked', 'random', 'skill_game', 'pressure_game', 'on_course']

// A session's minutes by practice mode as one stacked bar, the modes named under it.
function ModeBar({ parts }: { parts: { type: BlockType; minutes: number }[] }) {
  const byMode = new Map<BlockType, number>()
  for (const p of parts) byMode.set(p.type, (byMode.get(p.type) ?? 0) + p.minutes)
  const modes = MODE_ORDER.filter((m) => (byMode.get(m) ?? 0) > 0)
  if (modes.length === 0) return null
  return (
    <View accessible accessibilityLabel={modes.map((m) => `${BLOCK_TYPE_LABEL[m]} ${byMode.get(m)} minutes`).join(', ')}>
      <View style={{ flexDirection: 'row', height: 10, gap: 2 }}>
        {modes.map((m) => (
          <View key={m} style={{ flex: byMode.get(m)!, backgroundColor: MODE_COLOR[m], borderRadius: 1 }} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 4, marginTop: 8 }}>
        {modes.map((m) => (
          <View key={m} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <View style={{ width: 8, height: 8, backgroundColor: MODE_COLOR[m], borderRadius: 1 }} />
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: INK_DIM, fontSize: 12 }]}>
              {BLOCK_TYPE_LABEL[m]} <Text style={[TYPE.serifUpright, { color: INK }]}>{byMode.get(m)}</Text>
            </Text>
          </View>
        ))}
      </View>
    </View>
  )
}

export function SessionBlock({
  session,
  drillsById,
  completed,
  onToggle,
  locked,
}: {
  session: StoredSession
  drillsById: Record<string, DrillRow>
  completed: Set<string>
  onToggle?: (blockId: string) => void
  /** A past plan: the boxes show what was ticked but don't tick. */
  locked?: boolean
}) {
  const blocks = [...(session.blocks ?? [])].sort((a, b) => a.order - b.order)
  const doneCount = blocks.filter((b) => completed.has(b.id)).length
  const allDone = blocks.length > 0 && doneCount === blocks.length
  // Finished here and now (not loaded finished): the stamp lands, the title is
  // underlined by hand, and the phone says so.
  // Set in render, not an effect, so a stamp never shows settled for a frame first.
  const [wasDone, setWasDone] = useState(allDone)
  const [fresh, setFresh] = useState(false)
  if (wasDone !== allDone) {
    setWasDone(allDone)
    setFresh(allDone)
  }
  useEffect(() => {
    if (fresh) haptic('success')
  }, [fresh])
  return (
    <PaperTile style={{ marginBottom: 22 }} innerStyle={{ paddingHorizontal: 14, paddingTop: 16, paddingBottom: 4, borderColor: allDone ? ACCENT : P.ink }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 12 }}>
        <View style={{ flex: 1 }}>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serifUpright, { color: INK, fontSize: 20, lineHeight: 25 }]}>
            {session.title}
          </Text>
          {allDone ? <TitleUnderline play={fresh} /> : null}
        </View>
        {allDone ? (
          <DoneStamp minutes={session.total_minutes} fresh={fresh} />
        ) : (
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: INK_DIM, fontSize: 13, marginTop: 4 }]}>
            {doneCount > 0 ? `${doneCount} of ${blocks.length} done` : `${session.total_minutes} min`}
          </Text>
        )}
      </View>
      <View style={{ marginBottom: 12 }}>
        <ModeBar parts={blocks} />
      </View>
      {blocks.map((block, i) => (
        <DrillRowItem
          key={block.id ?? `${block.drill_id}-${i}`}
          block={block}
          drill={block.drill_id ? drillsById[block.drill_id] : undefined}
          completed={completed.has(block.id)}
          onToggle={locked || !onToggle ? undefined : () => onToggle(block.id)}
        />
      ))}
    </PaperTile>
  )
}

// A letterpress rubber stamp, 'Done · 70 min', pressed on at a slight angle.
// Fresh, it lands from 1.18× (220 ms, a small back-out) and settles with a
// touch of ink bleed; Reduce Motion, it fades in at its final pose (120 ms).
// Loaded done, it is simply there.
function DoneStamp({ minutes, fresh }: { minutes: number; fresh: boolean }) {
  const reduce = useReducedMotion()
  const land = useSharedValue(fresh ? 0 : 1)
  // The stamp mounts as the session finishes, so `fresh` at mount says it all.
  useEffect(() => {
    if (!fresh) return
    land.value = withTiming(1, reduce ? { duration: 120 } : { duration: 220, easing: Easing.out(Easing.back(1.4)) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(land.value, 1) * 0.92,
    transform: [{ rotate: '-4deg' }, { scale: reduce ? 1 : 1.18 - 0.18 * land.value }],
  }))
  return (
    <Animated.View
      accessible
      accessibilityLabel={`Done, ${minutes} minutes`}
      style={[{ borderWidth: 1.5, borderColor: ACCENT, borderRadius: 2, paddingHorizontal: 7, paddingVertical: 2, marginTop: 2 }, style]}
    >
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: ACCENT, fontSize: 15, lineHeight: 19 }]}>
        Done · {minutes} min
      </Text>
    </Animated.View>
  )
}

const UNDERLINE = [{ m: pencilUnderline(), at: 0 }]

// The session title, underlined by hand once it is done (drawn in when fresh).
function TitleUnderline({ play }: { play: boolean }) {
  return <PencilDraw marks={UNDERLINE} width={56} height={13} viewBox="-17 -4 34 8" play={play} delay={120} duration={260} style={{ marginTop: 2 }} />
}

const AnimatedPath = Animated.createAnimatedComponent(Path)
const CHECK = 'M2.5 6.2 5 8.7 9.5 3.5'
const CHECK_LEN = 12

// The tick box's check on its own, drawn in as it mounts (static under
// Reduce Motion): the note's 'Saved'.
export function DrawnCheck({ color, size = 12 }: { color: string; size?: number }) {
  const reduce = useReducedMotion()
  const drawn = useSharedValue(reduce ? 1 : 0)
  useEffect(() => {
    if (!reduce) drawn.value = withDelay(80, withTiming(1, { duration: 260, easing: Easing.out(Easing.exp) }))
  }, [reduce, drawn])
  const props = useAnimatedProps(() => ({ strokeDashoffset: CHECK_LEN * (1 - drawn.value) }))
  return (
    <Svg width={size} height={size} viewBox="0 0 12 12">
      <AnimatedPath d={CHECK} stroke={color} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" fill="none" strokeDasharray={CHECK_LEN} animatedProps={props} />
    </Svg>
  )
}

// The tick: the box pops past full size and settles, with a light haptic, and
// the check draws itself in as web's prac-check does (260 ms after 80 ms).
function TickBox({ checked, label, onPress }: { checked: boolean; label: string; onPress?: () => void }) {
  const reduce = useReducedMotion()
  const scale = useSharedValue(1)
  const drawn = useSharedValue(checked ? 1 : 0)
  useOnChange(checked, (on) => {
    if (!on || reduce) {
      drawn.value = on ? 1 : 0
      return
    }
    drawn.value = 0
    drawn.value = withDelay(80, withTiming(1, { duration: 260, easing: Easing.out(Easing.exp) }))
  })
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
  const checkProps = useAnimatedProps(() => ({ strokeDashoffset: CHECK_LEN * (1 - drawn.value) }))
  return (
    <PressableTouch
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled: !onPress }}
      accessibilityLabel={label}
      hitSlop={10}
      disabled={!onPress}
      onPress={() => {
        if (!onPress) return
        if (!checked) {
          if (!reduce) scale.value = withSequence(withTiming(0.75, { duration: 70 }), withSpring(1, { damping: 7, stiffness: 320 }))
          haptic('toggleOn')
        } else {
          haptic('toggleOff')
        }
        onPress()
      }}
    >
      <Animated.View
        style={[
          {
            width: 24,
            height: 24,
            borderRadius: 2,
            marginTop: 1,
            borderWidth: 1,
            borderColor: checked ? ACCENT : P.lineStrong,
            backgroundColor: checked ? ACCENT : P.raised,
            alignItems: 'center',
            justifyContent: 'center',
          },
          style,
        ]}
      >
        {checked ? (
          <Svg width={14} height={14} viewBox="0 0 12 12">
            <AnimatedPath
              d={CHECK}
              stroke={CREAM}
              strokeWidth={1.7}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
              strokeDasharray={CHECK_LEN}
              animatedProps={checkProps}
            />
          </Svg>
        ) : null}
      </Animated.View>
    </PressableTouch>
  )
}

// The drill name, struck through by a 1 px ink line per printed line that
// grows from the left (240 ms) when the drill is ticked, as web's prac-strike.
function StruckName({ name, struck }: { name: string; struck: boolean }) {
  const reduce = useReducedMotion()
  const [lines, setLines] = useState<TextLayoutLine[]>([])
  const grow = useSharedValue(struck ? 1 : 0)
  useOnChange(struck, (on) => {
    grow.value = on && !reduce ? withTiming(1, { duration: 240, easing: Easing.out(Easing.cubic) }) : on ? 1 : 0
  })
  const strike = useAnimatedStyle(() => ({ transform: [{ scaleX: grow.value }] }))
  return (
    <View style={{ flex: 1 }}>
      <Text
        maxFontSizeMultiplier={FONT_CAP}
        onTextLayout={(e) => setLines(e.nativeEvent.lines)}
        style={[TYPE.serif, { color: struck ? INK_MUTE : INK, fontSize: 18, lineHeight: 23 }]}
      >
        {name}
      </Text>
      {lines.map((l, i) => (
        <Animated.View
          key={i}
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              left: l.x,
              top: l.y + l.height * 0.58,
              width: l.width,
              height: 1,
              backgroundColor: INK_MUTE,
              transformOrigin: 'left',
            },
            strike,
          ]}
        />
      ))}
    </View>
  )
}

function DrillRowItem({
  block,
  drill,
  completed,
  onToggle,
}: {
  block: StoredBlock
  drill: DrillRow | undefined
  completed: boolean
  onToggle?: () => void
}) {
  const [open, setOpen] = useState(false)
  const name = drill?.name ?? 'Drill'
  const facilities = drill?.facility ?? []
  const instructions = drill?.instructions?.trim() || drill?.description?.trim() || ''
  const canExpand = instructions.length > 0
  const meta = [BLOCK_TYPE_LABEL[block.type] ?? block.type, ...facilities.map((f) => FACILITY_LABEL[f] ?? f)].join(' · ')
  return (
    <View style={{ borderTopWidth: 1, borderColor: LINE, paddingVertical: 14 }}>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <TickBox checked={completed} label={`Mark ${name} done`} onPress={onToggle} />
        {/* Everything but the box opens the how-to. */}
        <PressableTouch
          onPress={() => {
            if (!canExpand) return
            if (!open) haptic('tick')
            setOpen((o) => !o)
          }}
          disabled={!canExpand}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={`${name}${canExpand ? `, tap to ${open ? 'close' : 'read how'}` : ''}`}
          style={{ flex: 1 }}
        >
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <StruckName name={name} struck={completed} />
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serifUpright, { color: INK, fontSize: 19, lineHeight: 23 }]}>
              {block.minutes}
              <Text style={[TYPE.body, { color: INK_DIM, fontSize: 12 }]}> min</Text>
            </Text>
            {canExpand ? (
              <View style={{ paddingTop: 4 }}>
                <OpenMark open={open} />
              </View>
            ) : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
            <View style={{ width: 8, height: 8, backgroundColor: MODE_COLOR[block.type], borderRadius: 1 }} />
            <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...META, flex: 1 }}>
              {meta}
              {block.target != null ? ` · target ${block.target}` : ''}
            </Text>
          </View>
          {/* Kept and dimmed once done, so ticking doesn't make the row jump. */}
          {block.rationale ? (
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: completed ? INK_MUTE : INK_DIM, fontSize: 13, lineHeight: 19, marginTop: 6 }]}>
              {block.rationale}
            </Text>
          ) : null}
          {canExpand ? (
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: INK_DIM, fontSize: 13, marginTop: 6, textDecorationLine: 'underline' }]}>
              {open ? 'Hide how to run it' : 'How to run it'}
            </Text>
          ) : null}
        </PressableTouch>
      </View>

      {open && canExpand ? (
        <Reveal style={{ marginTop: 12, marginLeft: 36, paddingLeft: 12, borderLeftWidth: 2, borderColor: LINE }}>
          {renderInstructions(instructions)}
          {drill?.source ? (
            <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...META, fontSize: 11, marginTop: 12 }}>
              From {drill.source}
            </Text>
          ) : null}
        </Reveal>
      ) : null}
    </View>
  )
}

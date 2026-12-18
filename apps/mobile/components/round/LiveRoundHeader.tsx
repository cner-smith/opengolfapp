import { useState, type ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { TYPE } from '../../lib/typography'
import { HardShadow, Key, KeyText, PaperSurface } from '../paper/Paper'
import { HeroRow } from '../paper/HeroRow'
import { RollSwap } from '../paper/RollSwap'
import { Icon } from '../paper/icons'
import { FONT_CAP, MAP_FONT_CAP, P, R } from '../paper/tokens'
import { PressableTouch } from '../ui/PressableTouch'
import { CoachTarget } from '../help/CoachMarks'

const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth']

interface LiveRoundHeaderProps {
  holeNumber: number
  holeCount: number
  par: number
  yardsLabel: string | null
  /** Null = no shot named: a finished hole with none picked (#1875). */
  shotNumber: number | null
  /** A finished hole with no shot picked: its score takes the shot's place. */
  score?: number | null
  distance: { value: string; unit: string } | null
  /** Changes on a Mark / hole change / picked shot: the hero rolls over (LIV-08). */
  heroRollKey: string
  /** A pin is set but there's no ball to measure from yet. */
  noBall?: boolean
  /** The hole's review is up (holed out or finished): no next shot to measure. */
  holeOver?: boolean
  expected: number | null
  /** The handicap index `expected` is for; null = none set (DEFAULT_HANDICAP). */
  handicap: number | null
  onLeave: () => void
  onPrev: () => void
  onNext: () => void
  onOpenScorecard: () => void
  onOpenMenu: () => void
  /** "?" — walk through what's on this screen (#900). */
  onHelp: () => void
}

// Live-round header (#611 §3): paper, hole nav row over the hero row
// (distance to the pin, expected strokes, Card key).
export function LiveRoundHeader(p: LiveRoundHeaderProps) {
  const insets = useSafeAreaInsets()
  const ordinal = p.shotNumber == null ? null : ORDINAL[p.shotNumber - 1] ?? `${p.shotNumber}th`
  const tail = ordinal ? ` · ${ordinal} shot` : p.score ? ` · ${p.score} ${p.score === 1 ? 'stroke' : 'strokes'}` : ''
  // The page turn's direction, latched once per hole change. Read from a ref
  // moved on in an effect, a re-render before RollSwap's turn started (it waits
  // two frames) saw the new hole as "last" and turned ‹ the way of ›.
  const [turn, setTurn] = useState({ hole: p.holeNumber, dx: 14 })
  if (turn.hole !== p.holeNumber) setTurn({ hole: p.holeNumber, dx: p.holeNumber > turn.hole ? 14 : -14 })
  return (
    <PaperSurface style={{ paddingTop: insets.top, borderBottomWidth: 1, borderBottomColor: P.ink, zIndex: 2 }}>
      <CoachTarget id="live.holes" style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingHorizontal: 2 }}>
        <NavButton label="Leave round and return home" onPress={p.onLeave}>
          <Icon.back size={22} />
        </NavButton>
        <NavButton label="Previous hole" onPress={p.onPrev} disabled={p.holeNumber === 1}>
          <Icon.prev size={20} color={P.inkDim} />
        </NavButton>
        <View style={{ flex: 1, alignItems: 'center', paddingVertical: 3 }}>
          {/* Full row width: sized to its content, Android under-measures the
              italic Fraunces title and wraps the number onto a clipped line. */}
          {/* LIV-08: a hole change turns the title like a page, the way the
              round moved (old leaves 14 dp, 160 ms; new arrives, 200 ms). The
              Par · yd line turns with it, so it never names the new hole
              under the old title while the turn waits to start. */}
          <View style={{ alignSelf: 'stretch' }}>
            <RollSwap swapKey={p.holeNumber} dx={turn.dx} outMs={160} inMs={200}>
              <Text maxFontSizeMultiplier={FONT_CAP}
                numberOfLines={1}
                style={[TYPE.serif, { alignSelf: 'stretch', textAlign: 'center', fontSize: 24, lineHeight: 28, color: P.ink }]}
              >
                {`Hole ${p.holeNumber}`}
              </Text>
              <Text
                maxFontSizeMultiplier={MAP_FONT_CAP}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                style={[TYPE.body, { fontSize: 13, color: P.ink, textAlign: 'center' }]}
              >
                Par {p.par}
                {p.yardsLabel ? ` · ${p.yardsLabel}` : ''}{tail}
              </Text>
            </RollSwap>
          </View>
        </View>
        <NavButton label="Next hole" onPress={p.onNext} disabled={p.holeNumber >= p.holeCount}>
          <Icon.next size={20} color={P.inkDim} />
        </NavButton>
        <NavButton label="What's on this screen" onPress={p.onHelp}>
          {/* Thin space after: Android clips the italic ?'s hook at its layout edge. */}
          <Text maxFontSizeMultiplier={1} style={[TYPE.serif, { fontSize: 20, lineHeight: 24, color: P.inkDim }]}>{'?\u2009'}</Text>
        </NavButton>
        <NavButton label="Round options" onPress={p.onOpenMenu}>
          <Icon.more size={20} />
        </NavButton>
      </CoachTarget>
      <CoachTarget id="live.hero">
      <HeroRow
        distance={p.distance}
        rollKey={p.heroRollKey}
        emptyLabel={p.holeOver ? 'hole\nplayed' : p.shotNumber == null ? 'pick a\nshot' : p.noBall ? 'mark your\nball' : undefined}
        expected={p.expected}
        handicap={p.handicap}
        trailing={
          <CoachTarget id="live.card">
            <Key
              accessibilityLabel="Open scorecard"
              onPress={p.onOpenScorecard}
              faceStyle={{ minHeight: 44, flexDirection: 'row', gap: 6, paddingLeft: 9, paddingRight: 10 }}
            >
              <Icon.card size={18} />
              <KeyText fit>Card</KeyText>
            </Key>
          </CoachTarget>
        }
      />
      </CoachTarget>
    </PaperSurface>
  )
}

export function NavButton({
  label,
  onPress,
  disabled,
  children,
}: {
  label: string
  onPress: () => void
  disabled?: boolean
  children: ReactNode
}) {
  return (
    <PressableTouch
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      android_ripple={{ color: P.well }}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.3 : 1 }}
    >
      {children}
    </PressableTouch>
  )
}

// ⋮ menu (§11): raised paper panel under header row 1, no scrim. Not a Modal —
// its rows open the confirm dialogs, one presented modal at a time (#293).
export function RoundOptionsMenu({
  onClose,
  onEndRound,
  onDeleteRound,
}: {
  onClose: () => void
  onEndRound: () => void
  onDeleteRound: () => void
}) {
  const insets = useSafeAreaInsets()
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close menu"
        onPress={onClose}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 20 }}
      />
      <HardShadow dx={3} dy={3} style={{ position: 'absolute', top: insets.top + 52, right: 12, width: 228, zIndex: 21 }}>
        <View style={{ backgroundColor: P.raised, borderWidth: 1, borderColor: P.ink, borderRadius: R, paddingVertical: 4 }}>
          <MenuRow label="End round early" onPress={onEndRound} divider />
          <MenuRow label="Delete round" onPress={onDeleteRound} color={P.neg} />
        </View>
      </HardShadow>
    </>
  )
}

function MenuRow({
  label,
  onPress,
  color = P.ink,
  divider,
}: {
  label: string
  onPress: () => void
  color?: string
  divider?: boolean
}) {
  return (
    <PressableTouch
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      android_ripple={{ color: P.well }}
      style={{
        minHeight: 48,
        justifyContent: 'center',
        paddingHorizontal: 16,
        borderBottomWidth: divider ? 1 : 0,
        borderBottomColor: P.line,
      }}
    >
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 15, color }]}>{label}</Text>
    </PressableTouch>
  )
}

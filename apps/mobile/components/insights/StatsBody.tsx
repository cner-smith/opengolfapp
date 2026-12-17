import { useCallback, useEffect, useMemo, useState } from 'react'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated'
import { Linking, Pressable, Text, useWindowDimensions, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
// The gesture-handler ScrollView, so the trend's hold-to-read takes over from
// scrolling once it activates (a plain RN ScrollView can still steal it).
import { ScrollView } from 'react-native-gesture-handler'
import {
  clubDistanceStats,
  computeDetailedStats,
  DEFAULT_HANDICAP,
  formatClubName,
  formatShotCount,
  formatEnumLabel,
  formatMissLabel,
  resultQualityWord,
  isPartialRound,
  wholeRoundWindow,
  roundHolesPlayed,
  sgBreakdown,
  sgFinding,
  formatWholeHandicap,
  sgStandouts,
  YARDS_TO_METERS,
  type ApproachBandStat,
  type DetailedRound,
  type DetailedStats,
  type SGAverages,
} from '@oga/core'
import { getProfile, getRoundsWithDetails } from '@oga/supabase'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../hooks/useAuth'
import { getCached, setCached } from '../../lib/screenCache'
import { useUnits } from '../../hooks/useUnits'
import { Entrance } from '../../components/ui/Entrance'
import { TYPE } from '../../lib/typography'
import { SectionHead, StatTile } from '../../components/paper/Section'
import { FONT_CAP, P } from '../../components/paper/tokens'
import { StatsEmpty, StatsPartialOnly } from '../../components/stats/StatsPreview'
import { ApproachBandRow, BestRoundTile, LedgerRow, PuttStrip, Sparkline } from '../../components/stats/StatsLedger'
import { ClubHistory } from '../../components/stats/ClubHistory'
import { StatsSkeleton } from './InsightsSkeleton'
import { SERIES, SgTiles, TrendChart, type SeriesKey } from './SgTrend'
import { haptic } from '../../lib/haptics'
import { useCountUp } from '../../hooks/useCountUp'
import { Key, KeyText, Rocker } from '../paper/Paper'
import { WEB_URL } from '../../lib/webLinks'

// Short labels for the standout callout, keyed to SGAverages (camelCase);
// kept identical to the web stats page so the prose reads the same. #522
const SG_STANDOUT_LABEL: Record<keyof SGAverages, string> = {
  offTee: 'Off the tee',
  approach: 'Approach',
  aroundGreen: 'Around the green',
  putting: 'Putting',
}
// Two stat tiles per row, filling it edge to edge: a basis over a third keeps
// a third tile off the line, and grow takes up what the gap leaves.
const TILE = { flexGrow: 1, flexBasis: '40%' } as const


const N_OPTIONS = ['5', '10', '20'] as const

// The Scoring side of Insights (#1535). It owns the rounds window: a rocker at
// the top of the body, as on the web phone layout (#1640).
export function StatsBody() {
  const { user } = useAuth()
  const [n, setN] = useState(10)
  // The trend opens on the headline's weakest category, so the chart tells
  // the sentence above it (#1635, as the web #1726); a tile brings its own
  // line forward and 'Show all four' levels them. undefined = not picked yet.
  const [picked, setPicked] = useState<SeriesKey | null | undefined>(undefined)
  // Fetch the max window (L20) once and slice client-side per toggle — the
  // L5/L10/L20 chips used to refire the whole nested query (#599). Seeded
  // from the screen cache so a revisit renders instantly.
  const [allRounds, setAllRounds] = useState<DetailedRound[]>(
    () => getCached<DetailedRound[]>('stats:rounds') ?? [],
  )
  // 'failed' only before any answer: a cold open offline must not read as a
  // player with no rounds (#1819). A failed revisit keeps the numbers shown.
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>(() =>
    getCached<DetailedRound[]>('stats:rounds') == null ? 'loading' : 'ready',
  )
  // Bumped by Try again: a new focus callback re-runs both fetches.
  const [attempt, setAttempt] = useState(0)
  // Player's handicap for SG baselines. Web (useDetailedStats) already uses
  // the profile value; hardcoding DEFAULT_HANDICAP here benchmarked every
  // player against the default bracket and made mobile disagree with web on
  // the same rounds (#673). Undefined until the profile loads: computing
  // against the default meanwhile showed a 15-handicap baseline that then
  // jumped (#1197). Cached like the rounds so a warm open stays instant.
  const [handicap, setHandicap] = useState(() => getCached<number | null>('stats:handicap'))

  // Insights is a tab, so it stays mounted: refetch on every focus, not on
  // mount, or a round saved meanwhile never reaches the numbers (#1800).
  useFocusEffect(
    useCallback(() => {
      if (!user) return
      let active = true
      getProfile(supabase, user.id).then(({ data, error }) => {
        if (!active) return
        if (error) {
          // eslint-disable-next-line no-console
          console.error('[stats/getProfile]', error.message)
        }
        const h = (data as { handicap_index?: number | null } | null)?.handicap_index ?? null
        // A failed revisit keeps the known handicap; only a first load falls back.
        setHandicap((cur) => (error && cur !== undefined ? cur : h))
        if (!error) setCached('stats:handicap', h)
      })
      return () => {
        active = false
      }
    }, [user?.id, attempt]),
  )
  const { width: screenWidth } = useWindowDimensions()
  const { unit, toDisplay } = useUnits()

  // Skeleton only until the first answer: a revisit revalidates behind the
  // numbers already shown, even after a finished round cleared the screen
  // cache (#1800). A failed fetch keeps what's on screen.
  useFocusEffect(
    useCallback(() => {
      if (!user) return
      let active = true
      // 2× buffer so L20 can still reach 20 whole rounds past any partials;
      // a user with >20 partials in their last 40 gets a shorter L20.
      getRoundsWithDetails(supabase, user.id, 40).then(({ data, error }) => {
        if (!active) return
        if (error) {
          // eslint-disable-next-line no-console
          console.error('[stats/getRoundsWithDetails]', error.message)
        } else {
          const rows = (data as unknown as DetailedRound[] | null) ?? []
          setAllRounds(rows)
          setCached('stats:rounds', rows)
        }
        setStatus((cur) => (error && cur !== 'ready' ? 'failed' : 'ready'))
      })
      return () => {
        active = false
      }
    }, [user?.id, attempt]),
  )

  // The visible window runs back to the n-th most recent WHOLE round (#932).
  // Round-level numbers (SG cards, trend, headline) read only the whole
  // rounds; partials inside the span still feed per-hole stats, matching
  // computeDetailedStats' contract (packages/core/src/stats.ts).
  const rounds = useMemo(() => wholeRoundWindow(allRounds, n), [allRounds, n])
  const wholeRounds = useMemo(
    () => rounds.filter((r) => !isPartialRound(r.hole_scores, r.hole_count)),
    [rounds],
  )

  const avgs = useMemo(() => {
    const { breakdown } = sgBreakdown(wholeRounds)
    // null = no round has the category: a gap ("—"), never 0 (#1450).
    return SERIES.map((s) => ({ ...s, value: breakdown.find((b) => b.key === s.key)?.value ?? null }))
  }, [wholeRounds])

  // Per-club total distance (max/min/avg), from every tracked shot's
  // start→end across the loaded rounds.
  const clubDistances = useMemo(
    () =>
      clubDistanceStats(
        rounds.flatMap((r) => (r.hole_scores ?? []).flatMap((hs) => hs.shots ?? [])),
      ),
    [rounds],
  )

  const stats: DetailedStats | null = useMemo(
    () =>
      rounds.length > 0 && handicap !== undefined
        ? computeDetailedStats(rounds, handicap ?? DEFAULT_HANDICAP)
        : null,
    [rounds, handicap],
  )
  const weakest = stats ? sgStandouts(stats.sg).weakest : null
  const focus = picked === undefined ? (SERIES.find((s) => s.trend === weakest?.key)?.key ?? null) : picked

  // Headline scoring figures count in, as on the web and Home (#1634).
  const avgScore = useCountUp(stats?.scoring.avgScore ?? null)
  const bestScore = useCountUp(stats?.scoring.bestRound ?? null)
  const bandMax = Math.max(0.5, ...(stats?.approachByDistance ?? []).map((b) => Math.abs(b.avgSg ?? 0)))

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 40 }}>
        <Rocker
          options={N_OPTIONS.map((v) => ({ value: v, label: `Last ${v}`, accessibilityLabel: `Last ${v} rounds` }))}
          value={String(n) as (typeof N_OPTIONS)[number]}
          onChange={(v) => v && setN(Number(v))}
          height={40}
          fontSize={13}
          style={{ marginBottom: 22 }}
        />
        {status === 'loading' || handicap === undefined ? (
          <StatsSkeleton />
        ) : status === 'failed' ? (
          <View style={{ alignItems: 'flex-start', gap: 12 }}>
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.neg, fontSize: 13 }]}>
              Couldn't load your rounds. Check your connection and try again.
            </Text>
            <Key
              accessibilityLabel="Try again"
              onPress={() => {
                setStatus('loading')
                setAttempt((a) => a + 1)
              }}
              faceStyle={{ minHeight: 44, paddingHorizontal: 14 }}
            >
              <KeyText size={13}>Try again</KeyText>
            </Key>
          </View>
        ) : rounds.length === 0 ? (
          <StatsEmpty />
        ) : wholeRounds.length === 0 ? (
          // Partial rounds only (#1078): the averages would read 0.00.
          <StatsPartialOnly
            holes={roundHolesPlayed(rounds[0]!.hole_scores, rounds[0]!.hole_count)?.played ?? null}
            // getRoundsWithDetails selects courses(name); DetailedRound doesn't declare it.
            course={(rounds[0] as { courses?: { name: string | null } | null }).courses?.name ?? null}
          />
        ) : (
          <>
            {/* Drawn in the skeleton's place in the same frame: a fade here
                left the page blank for ~0.3 s between the two (INS-13). The
                figures count in and the bars grow instead. */}
            <Section title="Strokes gained">
              {stats && <StandoutCallout sg={stats.sg} />}
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13, marginBottom: 12 }]}>
                Per round, last {wholeRounds.length} round{wholeRounds.length === 1 ? '' : 's'}, against a{' '}
                {formatWholeHandicap(handicap ?? DEFAULT_HANDICAP)}-handicap.
              </Text>
              <SgTiles avgs={avgs} focus={focus} onFocus={setPicked} />
            </Section>

            <Entrance index={1}>
            <View style={{ marginBottom: 28 }}>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
                <SubHead>Round by round</SubHead>
                {focus != null && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      haptic('tick')
                      setPicked(null)
                    }}
                    hitSlop={10}
                  >
                    <Text
                      maxFontSizeMultiplier={FONT_CAP}
                      style={[TYPE.body, { color: P.inkDim, fontSize: 13, textDecorationLine: 'underline' }]}
                    >
                      Show all four
                    </Text>
                  </Pressable>
                )}
              </View>
              <TrendChart rounds={wholeRounds} focus={focus} width={screenWidth - 36} revealKey={n} />
              {stats && (
                <>
                  <SubHead style={{ marginTop: 22 }}>Approach by distance</SubHead>
                  {stats.approachByDistance.map((b, i) => (
                    <ApproachBandRow key={b.key} band={b} max={bandMax} index={i} />
                  ))}
                </>
              )}
            </View>
            </Entrance>

            {stats && (
              <Entrance index={2}>
              <Section title="Scoring">
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginBottom: 6 }}>
                  <StatTile style={TILE} label="Average score" value={fmtNum(avgScore, 1)} />
                  <BestRoundTile style={TILE} score={fmtInt(bestScore)} best={stats.best} />
                </View>
                <LedgerRow label="Worst round" value={fmtInt(stats.scoring.worstRound)} />
                <LedgerRow label="Par 3s" value={fmtNum(stats.scoring.avgPar3, 2)} />
                <LedgerRow label="Par 4s" value={fmtNum(stats.scoring.avgPar4, 2)} />
                <LedgerRow label="Par 5s" value={fmtNum(stats.scoring.avgPar5, 2)} />
                <LedgerRow label="Front nine" value={fmtNum(stats.scoring.front9Avg, 1)} note="Per hole" />
                <LedgerRow label="Back nine" value={fmtNum(stats.scoring.back9Avg, 1)} note="Per hole" />
                <View style={{ height: 14 }} />
                <ScoringDistBar
                  slices={stats.scoringDistribution.slices}
                  total={stats.scoringDistribution.total}
                />
              </Section>
              </Entrance>
            )}

            {stats && (
              <Entrance index={3}>
              <Section title="Ball striking">
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginBottom: 6 }}>
                  <StatTile style={TILE} label="Fairways hit" value={fmtPct(stats.ballStriking.fairwayPct)}><Sparkline values={stats.sparklines.fairwayPct} suffix="%" /></StatTile>
                  <StatTile style={TILE} label="Greens in regulation" value={fmtPct(stats.ballStriking.girPct)}><Sparkline values={stats.sparklines.girPct} suffix="%" /></StatTile>
                </View>
                <LedgerRow
                  label="Drive"
                  value={stats.ballStriking.drivingDistanceAvg != null ? toDisplay(stats.ballStriking.drivingDistanceAvg) : '—'}
                  note={stats.ballStriking.drivingSampleSize > 0 ? `Typical distance, ${stats.ballStriking.drivingSampleSize} drives` : undefined}
                />
                <LedgerRow
                  label="Approach proximity"
                  value={stats.ballStriking.proximityAvg != null ? toDisplay(stats.ballStriking.proximityAvg, 1) : '—'}
                />
              </Section>
              </Entrance>
            )}

            {stats && (
              <Entrance index={4}>
              <Section title="Short game">
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginBottom: 6 }}>
                  <StatTile style={TILE} label="Putts a round" value={fmtNum(stats.shortGame.puttsPerRound, 1)}><Sparkline values={stats.sparklines.puttsPerRound} /></StatTile>
                  <StatTile style={TILE} label="Up and down" value={fmtPct(stats.shortGame.upAndDownPct)}><Sparkline values={stats.sparklines.upAndDownPct} suffix="%" /></StatTile>
                </View>
                <LedgerRow label="Putts per green hit" value={fmtNum(stats.shortGame.puttsPerGir, 2)} />
                <PuttStrip split={stats.shortGame.puttSplit} />
                <LedgerRow label="Scrambling" value={fmtPct(stats.shortGame.scramblingPct)} />
                <LedgerRow label="Sand saves" value={fmtPct(stats.shortGame.sandSavePct)} />
              </Section>
              </Entrance>
            )}

            {stats && (
              <Entrance index={5}>
              {/* Not 'Patterns': the switch above already has a Patterns side
                  (#1639). Measurements of the player's game, never advice. */}
              <Section title="Misses and lies">
                <SubHead>Miss tendency</SubHead>
                {stats.missTendency.length === 0 ? (
                  <Insufficient note="Log how your shots went and the miss that comes up most shows here." />
                ) : (
                  <View style={{ borderTopWidth: 1, borderColor: P.line }}>
                    {stats.missTendency.map((e) => (
                      <StatRow
                        key={e.result}
                        label={formatMissLabel(e.result)}
                        sub={formatShotCount(e.count)}
                        value={`${e.pct.toFixed(0)}%`}
                      />
                    ))}
                  </View>
                )}

                <SubHead style={{ marginTop: 18 }}>Most costly lies</SubHead>
                {stats.costlyLies.length === 0 ? (
                  <Insufficient note="Five shots from a lie and it shows up here." />
                ) : (
                  <View style={{ borderTopWidth: 1, borderColor: P.line }}>
                    {stats.costlyLies.slice(0, 5).map((e, i) => (
                      <QualityRow key={e.lie} label={formatEnumLabel(e.lie)} shots={e.shots} quality={e.avgQuality} worst={i === 0} />
                    ))}
                  </View>
                )}

                <SubHead style={{ marginTop: 18 }}>Club accuracy</SubHead>
                {stats.clubAccuracy.length === 0 ? (
                  <Insufficient note="Mark where three shots with a club start, aim and finish, and how far off line they go shows here." />
                ) : (
                  <View style={{ flexDirection: 'row', gap: 14 }}>
                    <View style={{ flex: 1 }}>
                      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginBottom: 8 }]}>Most accurate</Text>
                      <View style={{ borderTopWidth: 1, borderColor: P.line }}>
                        {stats.clubAccuracy.slice(0, 5).map((e) => (
                          <StatRow
                            key={e.club}
                            label={formatClubName(e.club)}
                            sub={formatShotCount(e.shots)}
                            value={toDisplay(e.avgLateralYards, 1)}
                          />
                        ))}
                      </View>
                    </View>
                    {stats.clubAccuracy.length > 5 && (
                      <View style={{ flex: 1 }}>
                        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginBottom: 8 }]}>Least accurate</Text>
                        <View style={{ borderTopWidth: 1, borderColor: P.line }}>
                          {[...stats.clubAccuracy].reverse().slice(0, 5).map((e) => (
                            <StatRow
                              key={e.club}
                              label={formatClubName(e.club)}
                              sub={formatShotCount(e.shots)}
                              value={toDisplay(e.avgLateralYards, 1)}
                            />
                          ))}
                        </View>
                      </View>
                    )}
                  </View>
                )}

                <SubHead style={{ marginTop: 18 }}>Slope impact</SubHead>
                {stats.slopeImpact.forward.length === 0 && stats.slopeImpact.side.length === 0 ? (
                  <Insufficient note="Three shots from a slope and how they finish shows up here." />
                ) : (
                  <View style={{ gap: 14 }}>
                    {stats.slopeImpact.forward.length > 0 && (
                      <View style={{ flex: 1 }}>
                        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginBottom: 8 }]}>Forward</Text>
                        <View style={{ borderTopWidth: 1, borderColor: P.line }}>
                          {stats.slopeImpact.forward.map((e, i) => (
                            <QualityRow key={e.slope} label={formatEnumLabel(e.slope)} shots={e.shots} quality={e.avgQuality} worst={i === 0} />
                          ))}
                        </View>
                      </View>
                    )}
                    {stats.slopeImpact.side.length > 0 && (
                      <View style={{ flex: 1 }}>
                        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginBottom: 8 }]}>Side</Text>
                        <View style={{ borderTopWidth: 1, borderColor: P.line }}>
                          {stats.slopeImpact.side.map((e, i) => (
                            <QualityRow key={e.slope} label={formatEnumLabel(e.slope)} shots={e.shots} quality={e.avgQuality} worst={i === 0} />
                          ))}
                        </View>
                      </View>
                    )}
                  </View>
                )}

                <SubHead style={{ marginTop: 18 }}>Recovery from rough</SubHead>
                {stats.recovery.totalRoughShots === 0 ? (
                  <Insufficient note="Play a shot from the rough and how often you recover shows here." />
                ) : (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                    <StatTile style={TILE} label="Recovery rate" value={fmtPct(stats.recovery.recoveryPct)} />
                    <StatTile style={TILE} label="Rough shots" value={String(stats.recovery.totalRoughShots)} />
                  </View>
                )}
              </Section>
              </Entrance>
            )}

            {clubDistances.length > 0 && (
              <Entrance index={6}>
              <Section title="Club distances">
                <Text
                  style={[TYPE.body, {
                    color: '#8A8B7E',
                    fontSize: 12,
                    marginTop: -4,
                    marginBottom: 12,
                  }]}
                >
                  Total distance, to where the ball finished · avg (min–max)
                </Text>
                <View style={{ gap: 10 }}>
                  {clubDistances.map((c) => {
                    const conv = (y: number) =>
                      unit === 'meters' ? Math.round(y * YARDS_TO_METERS) : Math.round(y)
                    return (
                      <View
                        key={c.club}
                        style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}
                      >
                        <Text
                          style={[TYPE.bodyBold, {
                            flex: 1,
                            color: '#1C211C',
                            fontSize: 14,
                          }]}
                          numberOfLines={1}
                        >
                          {formatClubName(c.club)}
                        </Text>
                        <Text
                          style={[TYPE.serif, {
                            color: '#1C211C',
                            fontSize: 16,
                            fontVariant: ['tabular-nums'],
                          }]}
                        >
                          {toDisplay(c.avg)}
                        </Text>
                        <Text
                          style={[TYPE.body, {
                            width: 84,
                            textAlign: 'right',
                            color: '#5C6356',
                            fontSize: 12,
                            fontVariant: ['tabular-nums'],
                          }]}
                        >
                          {conv(c.min)}–{conv(c.max)}
                        </Text>
                        <Text
                          style={[TYPE.body, {
                            width: 26,
                            textAlign: 'right',
                            color: '#8A8B7E',
                            fontSize: 11,
                            fontVariant: ['tabular-nums'],
                          }]}
                        >
                          {c.count}
                        </Text>
                      </View>
                    )
                  })}
                </View>
              </Section>
              </Entrance>
            )}

            {clubDistances.length > 0 && (
              <Entrance index={7}>
                <ClubHistory clubDistances={clubDistances} unit={unit} width={screenWidth - 36} />
              </Entrance>
            )}
          </>
        )}
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Open the full dashboard on the web at oga.golf"
          onPress={() => Linking.openURL(WEB_URL)}
          hitSlop={12}
          style={{ alignSelf: 'flex-start', marginTop: 8 }}
        >
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12 }]}>
            Full dashboard on oga.golf ↗
          </Text>
        </Pressable>
      </ScrollView>
    </View>
  )
}

function Section({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <View style={{ marginBottom: 28 }}>
      <SectionHead title={title} />
      {children}
    </View>
  )
}

function SubHead({ children, style }: { children: React.ReactNode; style?: import('react-native').ViewStyle }) {
  return (
    <View style={style}>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 16, marginBottom: 8 }]}>
        {children}
      </Text>
    </View>
  )
}

function StatRow({
  label,
  sub,
  value,
}: {
  label: string
  sub: string
  value: string
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        borderBottomWidth: 1,
        borderColor: P.line,
        paddingVertical: 10,
        gap: 10,
      }}
    >
      {/* The count sits under the label, as in the lie rows, so a narrow
          Club accuracy column at large text never runs '5w' into '13 shots'. */}
      <View style={{ flex: 1 }}>
        <Text
          maxFontSizeMultiplier={FONT_CAP}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          style={[TYPE.body, { color: P.ink, fontSize: 15 }]}
        >
          {label}
        </Text>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginTop: 2 }]}>{sub}</Text>
      </View>
      <Text
        maxFontSizeMultiplier={FONT_CAP}
        style={[TYPE.serif, {
          color: P.ink,
          fontSize: 20,
        }]}
      >
        {value}
      </Text>
    </View>
  )
}

// A lie or slope row: how its shots tend to finish, as a word on a small
// diverging bar (the result-quality average, -1 bad … 1 solid), never a bare
// decimal that reads as strokes gained (#1639).
function QualityRow({ label, shots, quality, worst }: { label: string; shots: number; quality: number; worst: boolean }) {
  const half = Math.min(1, Math.abs(quality)) * 50
  const color = quality <= -0.15 ? P.neg : quality >= 0.15 ? P.forest : P.inkDim
  return (
    <View
      accessible
      accessibilityLabel={`${label}, ${formatShotCount(shots)}, ${resultQualityWord(quality, worst)}`}
      style={{ flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderColor: P.line, paddingVertical: 10, gap: 10 }}
    >
      <View style={{ flex: 1 }}>
        <Text maxFontSizeMultiplier={FONT_CAP} numberOfLines={1} style={[TYPE.body, { color: P.ink, fontSize: 15 }]}>{label}</Text>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginTop: 2 }]}>{formatShotCount(shots)}</Text>
      </View>
      {/* Sized to the word, so 'mostly solid' never wraps at large text. */}
      <View style={{ flexShrink: 0, alignItems: 'flex-end' }}>
        <Text maxFontSizeMultiplier={FONT_CAP} numberOfLines={1} style={[TYPE.serif, { color, fontSize: 16 }]}>{resultQualityWord(quality, worst)}</Text>
        <View style={{ width: 56, height: 8, marginTop: 4 }}>
          <View style={{ position: 'absolute', left: 0, right: 0, top: 4, height: 1, backgroundColor: P.line }} />
          <View style={{ position: 'absolute', left: '50%', top: -1, width: 1, height: 10, backgroundColor: P.ink }} />
          {half > 0 && (
            <View
              style={{
                position: 'absolute',
                top: 1,
                height: 7,
                left: quality >= 0 ? '50%' : `${50 - half}%`,
                width: `${half}%`,
                backgroundColor: quality >= 0 ? P.forest : P.neg,
              }}
            />
          )}
        </View>
      </View>
    </View>
  )
}

// Scoring distribution as one strip in PuttStrip's family (square, 1 px
// lineStrong), the % under it in serif rather than cream text on the slices,
// which failed contrast on par and eagle (#1638). Slices grow in from the left.
function ScoringDistBar({
  slices,
  total,
}: {
  slices: import('@oga/core').ScoringDistributionSlice[]
  total: number
}) {
  if (total === 0) return <Insufficient note="Score a few holes and how they finish shows up here." />
  const visible = slices.filter((s) => s.count > 0)
  return (
    <View
      accessible
      accessibilityLabel={visible.map((s) => `${s.label}: ${Math.round(s.pct)}%, ${s.count} holes`).join('; ')}
    >
      <View style={{ flexDirection: 'row', height: 16, borderWidth: 1, borderColor: P.lineStrong, marginBottom: 10 }}>
        {visible.map((s, i) => (
          <GrowSlice key={s.key} flex={s.count} color={s.color} index={i} first={i === 0} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 10 }}>
        {slices.map((s) => (
          <View key={s.key} style={{ width: '33.33%', paddingRight: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 8, height: 8, backgroundColor: s.color }} />
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 18, fontVariant: ['tabular-nums'] }]}>
                {Math.round(s.pct)}%
              </Text>
            </View>
            <Text maxFontSizeMultiplier={FONT_CAP} numberOfLines={1} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginTop: 2 }]}>
              {s.label} · {s.count}
            </Text>
          </View>
        ))}
      </View>
    </View>
  )
}

// One slice, growing from its left edge (420 ms out-cubic, 40 ms stagger).
// Reduce Motion: drawn.
function GrowSlice({ flex, color, index, first }: { flex: number; color: string; index: number; first: boolean }) {
  const reduce = useReducedMotion()
  const k = useSharedValue(reduce ? 1 : 0)
  useEffect(() => {
    if (reduce) {
      k.value = 1
      return
    }
    k.value = withDelay(index * 40, withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) }))
  }, [reduce, index, k])
  const style = useAnimatedStyle(() => ({ transform: [{ scaleX: k.value }] }))
  return (
    <Animated.View
      style={[
        { flex, backgroundColor: color, transformOrigin: 'left', borderLeftWidth: first ? 0 : 1, borderColor: P.chrome },
        style,
      ]}
    />
  )
}

function Insufficient({ note }: { note: string }) {
  return (
    <Text style={[TYPE.bodyItalic, { color: '#8A8B7E', fontSize: 13, marginBottom: 8 }]}>
      {note}
    </Text>
  )
}

function fmtNum(v: number | null, d: number): string {
  return v != null ? v.toFixed(d) : '—'
}

function fmtInt(v: number | null): string {
  return v != null ? String(Math.round(v)) : '—'
}

function fmtPct(v: number | null): string {
  return v != null ? `${v.toFixed(1)}%` : '—'
}

// Prose callout naming the leak (worst SG category) and, when distinct and
// positive, the strength. Co-located: single caller, no closure-per-render.
function StandoutCallout({ sg }: { sg: SGAverages }) {
  const { weakest, strongest } = sgStandouts(sg)
  if (!weakest) return null
  return (
    <View style={{ marginBottom: 4 }}>
      <Text
        style={[TYPE.serif, {
          color: '#1C211C',
          fontSize: 19,
          lineHeight: 25,
        }]}
      >
        {sgFinding(
          { label: SG_STANDOUT_LABEL[weakest.key], value: weakest.value },
          strongest && { label: SG_STANDOUT_LABEL[strongest.key], value: strongest.value },
          'softest area',
        )}
      </Text>
    </View>
  )
}

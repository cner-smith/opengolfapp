import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AccessibilityInfo, Alert, DeviceEventEmitter, SectionList, Text, useWindowDimensions, View } from 'react-native'
import Svg, { Circle, Polyline, Text as SvgText } from 'react-native-svg'
import { useFocusEffect, useRouter } from 'expo-router'
import NetInfo from '@react-native-community/netinfo'
import {
  bestRound,
  formatHandicapIndex,
  isStaleEmptyRound,
  parseLocalDate,
  roundsByMonth,
  scoreTrend,
  type RoundMonth,
  type ScoreTrend,
} from '@oga/core'
import { useReducedMotion } from 'react-native-reanimated'
import { deleteRound, getRoundsList } from '@oga/supabase'
import { supabase, userMessage } from '../../lib/supabase'
import {
  forgetSavedRound,
  isNetworkFailure,
  logReadError,
  noNetwork,
  offlineKeys,
  readCache,
  writeCache,
} from '../../lib/offlineCache'
import { useAuth } from '../../hooks/useAuth'
import { clearScreenCache, getCached, setCached } from '../../lib/screenCache'
import { AppBar } from '../../components/ui/AppBar'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Entrance } from '../../components/ui/Entrance'
import { TYPE } from '../../lib/typography'
import { Key, KeyText, PaperSurface } from '../../components/paper/Paper'
import { PaperTile } from '../../components/paper/Section'
import { ImportHistoryLink } from '../../components/home/RoundCTAs'
import { RoundRow, type RoundRowData } from '../../components/home/RoundRow'
import { FONT_CAP, P } from '../../components/paper/tokens'
import { useCountUp } from '../../hooks/useCountUp'
import { FONT } from '../../lib/typography'

interface ListedRound extends RoundRowData {
  created_at: string
}

export default function RoundsList() {
  const { user, offline: authOffline } = useAuth()
  const router = useRouter()
  // Seed from the screen cache for an instant render on revisit; the
  // focus fetch below re-runs every visit and replaces it (#599).
  const [rounds, setRounds] = useState<ListedRound[]>(
    () => getCached<ListedRound[]>('roundsList') ?? [],
  )
  // The empty state waits for the first fetch, so a slow load doesn't flash
  // "No rounds yet" at a player who has rounds.
  const [loaded, setLoaded] = useState(() => getCached<ListedRound[]>('roundsList') != null)
  // No signal and no rounds saved on this phone yet.
  const [offline, setOffline] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<{
    id: string
    name: string
  } | null>(null)
  const [deleting, setDeleting] = useState(false)

  // Signal coming back while the tab is open: read again, so "No signal."
  // or a saved list doesn't wait for the next visit (#1856). A fresh token
  // never sets `authOffline`, so that flag alone can't say it.
  const [reconnects, setReconnects] = useState(0)
  useFocusEffect(
    useCallback(() => {
      // Reachable, as the shot sync reads it (lib/sync.ts); the first event
      // only records where we start.
      let wasOn: boolean | undefined
      return NetInfo.addEventListener((s) => {
        const on = s.isConnected === true && s.isInternetReachable === true
        if (wasOn === false && on) setReconnects((n) => n + 1)
        wasOn = on
      })
    }, []),
  )

  // On focus, not mount: tab screens stay mounted, so a round ended after the
  // first visit would never appear (#1743; Home does the same, #705).
  useFocusEffect(
    useCallback(() => {
      if (!user) return
      let active = true
      // Set once the server answers, so a late saved list never replaces it.
      let fresh = false
      // The rounds this phone last saw, drawn at once so the tab is never
      // blank while a slow or failing read runs (#1856).
      const saved = readCache<ListedRound[]>(offlineKeys.roundsList(user.id)).then((rows) => {
        if (active && !fresh && rows) {
          setRounds(rows)
          setLoaded(true)
        }
        return rows
      })
      const noSignal = () =>
        void saved.then((rows) => {
          if (active && !fresh && !rows) setOffline(true)
        })
      void noNetwork().then((none) => {
        if (none) noSignal()
      })
      // Signed in from the stored session (#1005): the request would first wait
      // out auth-js's failed refresh (~26 s), so the saved list is all there is.
      // The effect runs again once the refresh lands and `authOffline` clears.
      if (authOffline) {
        noSignal()
        return () => {
          active = false
        }
      }
      getRoundsList(supabase, user.id, 500).then(({ data, error }) => {
        if (!active) return
        if (error) {
          logReadError('[rounds/getRecentRounds]', error)
          if (isNetworkFailure(error)) noSignal()
          return
        }
        if (data) {
          fresh = true
          // Old rounds with no scored hole stay out of the list (#1055).
          const kept = (data as ListedRound[]).filter((r) => !isStaleEmptyRound(r))
          setOffline(false)
          setRounds(kept)
          setCached('roundsList', kept)
          writeCache(offlineKeys.roundsList(user.id), kept)
          setLoaded(true)
        }
      })
      return () => {
        active = false
      }
    }, [user?.id, authOffline, reconnects]),
  )

  const handleDelete = useCallback(
    async (id: string, courseName: string) => {
      if (!user) return
      setDeleting(true)
      try {
        const { error } = await deleteRound(supabase, id, user.id)
        if (error) throw error
        // Wipe ALL cached screens — a stale home/round-detail cache would
        // resurrect the deleted round as a ghost (#705 redux).
        clearScreenCache()
        // The round screen stays mounted behind this one; tell it (#613).
        DeviceEventEmitter.emit('oga:roundDeleted', id)
        setRounds((prev) => prev.filter((r) => r.id !== id))
        // The saved offline lists too, or they would bring the round back offline.
        void forgetSavedRound(user.id, id)
        // Delay so VoiceOver doesn't swallow the announce while focus
        // shifts from the dismissing ConfirmDialog.
        setTimeout(() => {
          AccessibilityInfo.announceForAccessibility(
            `Deleted round at ${courseName}`,
          )
        }, 120)
      } catch (e) {
        // No signal is the usual cause; the round stays (#1880).
        Alert.alert('Delete failed', userMessage(e))
      } finally {
        setDeleting(false)
        setPendingDelete(null)
      }
    },
    [user],
  )

  // The best whole round of the newest 20 carries its pencil ring (#1723).
  const best = useMemo(() => bestRound(rounds, 20), [rounds])

  // A scorebook breaks by month (#1633): each month heads its rounds with its
  // count and average, and the heading sticks while its rounds scroll by.
  const months = useMemo(() => roundsByMonth(rounds), [rounds])
  const firstMonth = months[0]?.key

  // Charts first (#1624): the average and the score by round lead the list,
  // as on the web Rounds page. A dot scrolls to its round and flashes it.
  const trend = useMemo(() => scoreTrend(rounds, 20), [rounds])
  const handicap = getCached<{ handicap_index: number | null }>('home:profile')?.handicap_index ?? null
  const listRef = useRef<SectionList<ListedRound, RoundMonth<ListedRound>>>(null)
  const [flash, setFlash] = useState<{ id: string; n: number } | null>(null)
  // The round a scroll is still on its way to, for one retry.
  const target = useRef<string | null>(null)
  const scrollToRound = useCallback(
    (id: string) => {
      const sectionIndex = months.findIndex((m) => m.data.some((r) => r.id === id))
      if (sectionIndex < 0) return
      const itemIndex = months[sectionIndex]!.data.findIndex((r) => r.id === id)
      // itemIndex + 1: SectionList counts the section header as an item.
      listRef.current?.scrollToLocation({ sectionIndex, itemIndex: itemIndex + 1, viewPosition: 0.4 })
    },
    [months],
  )
  const showRound = useCallback(
    (id: string) => {
      target.current = id
      scrollToRound(id)
      setFlash((f) => ({ id, n: (f?.n ?? 0) + 1 }))
    },
    [scrollToRound],
  )

  const renderRound = useCallback(
    ({ item: r, index, section }: { item: ListedRound; index: number; section: RoundMonth<ListedRound> }) => {
      const row = (
        <RoundRow
          round={r}
          onRequestDelete={(id, name) => setPendingDelete({ id, name })}
          bestOf={r.id === best?.id ? best.of : undefined}
          flash={flash?.id === r.id ? flash.n : undefined}
        />
      )
      // Stagger only the first screenful; rows further down mount as they scroll in.
      return section.key === firstMonth && index < 8 ? <Entrance index={index}>{row}</Entrance> : row
    },
    [best, firstMonth, flash],
  )

  return (
    <PaperSurface style={{ flex: 1 }}>
      <AppBar title="All rounds" />
      {/* A virtualised list, not a ScrollView: it holds up to 500 rounds, each
          a Swipeable, and only the rows on screen should mount. */}
      <SectionList
        ref={listRef}
        sections={months}
        ListHeaderComponent={
          trend ? <ScoreTrendHeader trend={trend} handicap={handicap} bestId={best?.id ?? null} onDot={showRound} /> : null
        }
        // Rows aren't measured ahead: land near the round, then try again.
        onScrollToIndexFailed={(info) => {
          listRef.current?.getScrollResponder()?.scrollTo({ y: info.averageItemLength * info.index, animated: true })
          setTimeout(() => {
            const id = target.current
            target.current = null
            if (id) scrollToRound(id)
          }, 250)
        }}
        keyExtractor={(r) => r.id}
        renderItem={renderRound}
        renderSectionHeader={({ section }) => <MonthHead month={section} />}
        stickySectionHeadersEnabled
        initialNumToRender={12}
        windowSize={7}
        contentContainerStyle={{
          paddingHorizontal: 18,
          paddingTop: 12,
          paddingBottom: 28,
        }}
        ListEmptyComponent={
          !loaded ? (
            !offline ? null : (
              <PaperTile style={{ marginTop: 18 }} innerStyle={{ padding: 22 }}>
                <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 22 }]}>
                  No signal.
                </Text>
                <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 14, lineHeight: 20, marginTop: 8 }]}>
                  Your rounds show here once you're back online.
                </Text>
              </PaperTile>
            )
          ) : (
          <Entrance index={0}>
            <PaperTile style={{ marginTop: 18 }} innerStyle={{ padding: 22 }}>
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 22 }]}>
                No rounds yet.
              </Text>
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 14, lineHeight: 20, marginTop: 8, marginBottom: 18 }]}>
                Log your first round, or bring your history from another app, to start tracking strokes gained.
              </Text>
              <Key
                tone="primary"
                accessibilityLabel="Log a round"
                onPress={() => router.push('/(app)/round/new?mode=past')}
                faceStyle={{ minHeight: 50 }}
              >
                <KeyText tone="primary" bold size={15}>
                  Log a round
                </KeyText>
              </Key>
              <View style={{ marginTop: 10 }}>
                <ImportHistoryLink />
              </View>
            </PaperTile>
          </Entrance>
          )
        }
      />
      <ConfirmDialog
        visible={!!pendingDelete}
        title="Delete this round?"
        message={
          pendingDelete
            ? `${pendingDelete.name} will be removed along with its hole scores and shots. This cannot be undone.`
            : undefined
        }
        confirmLabel="Delete"
        destructive
        busy={deleting}
        onConfirm={async () => {
          if (pendingDelete)
            await handleDelete(pendingDelete.id, pendingDelete.name)
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </PaperSurface>
  )
}

// A month's heading: Fraunces italic 15 on an ink hairline, its count and
// average right; opaque paper, as it sticks over the rows.
function MonthHead({ month }: { month: RoundMonth<ListedRound> }) {
  // 18-hole average, then the 9s' own (#1926): never one mean of both.
  const meta = `${month.count} round${month.count === 1 ? '' : 's'}${month.average != null ? ` · ${month.average.toFixed(1)}` : ''}${month.nineAverage != null ? ` · 9 holes ${month.nineAverage.toFixed(1)}` : ''}`
  return (
    <View
      accessibilityRole="header"
      style={{
        flexDirection: 'row',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        backgroundColor: P.chrome,
        borderTopWidth: 1,
        borderBottomWidth: 1,
        borderTopColor: P.ink,
        borderBottomColor: P.line,
        paddingTop: 10,
        paddingBottom: 6,
        paddingHorizontal: 4,
      }}
    >
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 15 }]}>
        {month.title}
      </Text>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13, fontVariant: ['tabular-nums'] }]}>
        {meta}
      </Text>
    </View>
  )
}

// The ms since mount, ticking until `until`; Infinity under Reduce Motion, so
// whatever it times is simply there.
function useClock(until: number): number {
  const reduce = useReducedMotion()
  const [ms, setMs] = useState(reduce ? Infinity : 0)
  useEffect(() => {
    if (reduce) return setMs(Infinity)
    let raf = 0
    let t0 = 0
    const step = (now: number) => {
      if (!t0) t0 = now
      const e = now - t0
      setMs(e >= until ? Infinity : e)
      if (e < until) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [reduce, until])
  return ms
}

const CHART_H = 160
const PAD = { top: 10, right: 10, bottom: 22, left: 30 }
const DOT_MS = 18
const LINE_MS = 500
const GRAPHITE = P.graphite

// The average over the score-by-round chart (#1624), as the web Rounds page
// leads: Fraunces 40 counting up, the caption, then 3 dp ink dots with the
// three-round average as a forest line, dates at the ends; the best round's
// dot ringed in graphite (#1723). The dots ink in left to right (18 ms apart),
// then the line draws on (500 ms). A dot's 24 dp target scrolls to its round.
function ScoreTrendHeader({
  trend,
  handicap,
  bestId,
  onDot,
}: {
  trend: ScoreTrend
  handicap: number | null
  bestId: string | null
  onDot: (id: string) => void
}) {
  const { width: screen } = useWindowDimensions()
  const width = screen - 36
  const { points, average, axis } = trend
  const shown = useCountUp(average, { onceKey: 'rounds-avg' })
  const dotsMs = points.length * DOT_MS
  const ms = useClock(dotsMs + 120 + LINE_MS)
  const x = (i: number) => PAD.left + (i * (width - PAD.left - PAD.right)) / (points.length - 1)
  const y = (v: number) => PAD.top + ((axis.hi - v) * (CHART_H - PAD.top - PAD.bottom)) / (axis.hi - axis.lo)
  const line = points.flatMap((p, i) => (p.avg3 == null ? [] : [[x(i), y(p.avg3)] as const]))
  const length = line.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p[0] - line[i - 1]![0], p[1] - line[i - 1]![1])), 0)
  const drawn = Math.min(1, Math.max(0, (ms - dotsMs - 120) / LINE_MS))
  const short = (d: string) => parseLocalDate(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const first = points[0]!
  const last = points[points.length - 1]!
  return (
    <View style={{ marginBottom: 22 }}>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 40, lineHeight: 46, fontVariant: ['tabular-nums'] }]}>
        {shown.toFixed(1)}
      </Text>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13, marginTop: 2, marginBottom: 10 }]}>
        Average, last {points.length} rounds{handicap != null ? ` · ${formatHandicapIndex(handicap)} handicap` : ''}
      </Text>
      <Svg
        width={width}
        height={CHART_H}
        accessibilityLabel={`Scores from ${short(first.date)} to ${short(last.date)}, averaging ${average.toFixed(1)}`}
      >
        {axis.ticks.map((t) => (
          <SvgText key={t} x={PAD.left - 6} y={y(t) + 3} fontSize={10} fill="#8A8B7E" fontFamily={FONT.body} textAnchor="end">
            {String(t)}
          </SvgText>
        ))}
        {line.length >= 2 && (
          <Polyline
            points={line.map((p) => p.join(',')).join(' ')}
            fill="none"
            stroke={P.forest}
            strokeWidth={1.5}
            strokeDasharray={[length, length]}
            strokeDashoffset={length * (1 - drawn)}
          />
        )}
        {points.map((p, i) => {
          const o = Math.min(1, Math.max(0, (ms - i * DOT_MS) / 120))
          return (
            <Circle key={p.id} cx={x(i)} cy={y(p.score)} r={3} fill={P.ink} opacity={o} />
          )
        })}
        {points.map((p, i) =>
          p.id === bestId ? <Circle key={`b${p.id}`} cx={x(i)} cy={y(p.score)} r={7} fill="none" stroke={GRAPHITE} strokeWidth={1.2} opacity={ms === Infinity ? 0.9 : 0} /> : null,
        )}
        {points.map((p, i) => (
          <Circle
            key={`t${p.id}`}
            cx={x(i)}
            cy={y(p.score)}
            r={12}
            fill="transparent"
            onPress={() => onDot(p.id)}
            accessibilityLabel={`${short(p.date)}, ${p.score}`}
          />
        ))}
        <SvgText x={PAD.left} y={CHART_H - 6} fontSize={10} fill="#8A8B7E" fontFamily={FONT.body}>
          {short(first.date)}
        </SvgText>
        <SvgText x={width - PAD.right} y={CHART_H - 6} fontSize={10} fill="#8A8B7E" fontFamily={FONT.body} textAnchor="end">
          {short(last.date)}
        </SvgText>
      </Svg>
    </View>
  )
}

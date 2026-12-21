import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { Alert, DeviceEventEmitter, Pressable, ScrollView, Text, View } from 'react-native'
import NetInfo from '@react-native-community/netinfo'
import { bestRound, formatHandicapIndex, formatSG, homeSummary, isStaleEmptyRound, nineHoleAverageLine, pencilTick, pencilUnderline, sgCoversPhrase, wholeRoundsPhrase } from '@oga/core'
import Svg, { Path } from 'react-native-svg'
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { deleteRound, getProfile, getRecentRounds } from '@oga/supabase'
import type { Database } from '@oga/supabase'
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
import { useActiveRound } from '../../hooks/useActiveRound'
import { SYNC_DONE_EVENT, syncPendingShots } from '../../lib/sync'
import { pendingCount } from '../../lib/db'
import { clearScreenCache, getCached, setCached } from '../../lib/screenCache'
import { AppBar } from '../../components/ui/AppBar'
import { PressableTouch } from '../../components/ui/PressableTouch'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Entrance } from '../../components/ui/Entrance'
import { ResumeRoundBanner } from '../../components/home/ResumeRoundBanner'
import { SGBreakdown } from '../../components/home/SGBreakdown'
import { SGTrendChart } from '../../components/home/SGTrendChart'
import {
  ImportHistoryLink,
  LogPastRoundCTA,
  StartLiveRoundCTA,
} from '../../components/home/RoundCTAs'
import {
  RecentRoundsList,
  type RecentRoundRow,
} from '../../components/home/RecentRoundsList'
import { LearnPreview } from '../../components/home/LearnPreview'
import { IntroTour } from '../../components/onboarding/IntroTour'
import { introTourSeen, markIntroTourSeen } from '../../lib/introTour'
import { TYPE } from '../../lib/typography'
import { PaperTile, StatTile } from '../../components/paper/Section'
import { FONT_CAP, P } from '../../components/paper/tokens'
import { PaperSurface } from '../../components/paper/Paper'
import { PencilDraw, useMarkDraw } from '../../components/paper/PencilDraw'
import { useCountUp } from '../../hooks/useCountUp'

type Profile = Database['public']['Tables']['profiles']['Row']

interface RecentRound extends RecentRoundRow {
  created_at: string
  sg_off_tee: number | null
  sg_approach: number | null
  sg_around_green: number | null
  sg_putting: number | null
}

export default function Home() {
  const { user, offline: authOffline } = useAuth()
  const router = useRouter()
  const { replayTour } = useLocalSearchParams<{ replayTour?: string }>()
  // Seed from the screen cache so a revisit renders instantly; the focus
  // fetch below always re-runs and replaces this (#599).
  const [profile, setProfile] = useState<Profile | null>(
    () => getCached<Profile>('home:profile') ?? null,
  )
  const [rounds, setRounds] = useState<RecentRound[]>(
    () => getCached<RecentRound[]>('home:rounds') ?? [],
  )
  // A genuinely-new user has no cache → starts true (rounds not loaded yet);
  // a returning user with cache → starts false, harmless since their
  // rounds.length === 0 is already false. Drives the intro-tour anti-race gate.
  // Round ids Home has already shown, so one that arrives on a focus fetch
  // (a round just ended) can print in (#1620). Null until a list is known.
  const knownIds = useRef<Set<string> | null>(
    (() => {
      const cached = getCached<RecentRound[]>('home:rounds')
      return cached ? new Set(cached.map((r) => r.id)) : null
    })(),
  )
  const [freshId, setFreshId] = useState<string | null>(null)
  const [roundsLoading, setRoundsLoading] = useState(
    () => getCached<RecentRound[]>('home:rounds') == null,
  )
  // No signal and nothing saved on this phone yet.
  const [offline, setOffline] = useState(false)
  const activeRound = useActiveRound()
  // Start live round and the Resume banner share one slot: hold it and Log
  // past round, unseen, until the active-round check and the rounds answer,
  // so neither Resume (taller than Start) nor a late finding lede above moves
  // keys already drawn (#1802). At most SLOT_HOLD_MS, so a slow network never
  // keeps Start away.
  const [holdSlot, setHoldSlot] = useState(true)
  useEffect(() => {
    const t = setTimeout(() => setHoldSlot(false), SLOT_HOLD_MS)
    return () => clearTimeout(t)
  }, [])
  const slotHeld = (activeRound === undefined || roundsLoading) && holdSlot
  const [pending, setPending] = useState(0)
  const [pendingDelete, setPendingDelete] = useState<{
    id: string
    name: string
  } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [tourSeen, setTourSeen] = useState<boolean | null>(null) // null = not yet read

  // The "yardage book" preview lives at the bottom of the scroll; the hint
  // up top scrolls to it (captured y is relative to the scroll content
  // since the preview is a direct child of the contentContainer).
  const scrollRef = useRef<ScrollView>(null)
  const learnYRef = useRef(0)
  const scrollToLearn = useCallback(() => {
    scrollRef.current?.scrollTo({ y: learnYRef.current, animated: true })
  }, [])

  const handleDelete = useCallback(
    async (id: string) => {
      if (!user) return
      setDeleting(true)
      try {
        const { error } = await deleteRound(supabase, id, user.id)
        if (error) throw error
        // Wipe ALL cached screens — a stale rounds-list or round-detail
        // cache would resurrect the deleted round as a ghost (#705 redux).
        clearScreenCache()
        // The round screen stays mounted behind this one; tell it (#613).
        DeviceEventEmitter.emit('oga:roundDeleted', id)
        setRounds((prev) => prev.filter((r) => r.id !== id))
        // The saved offline lists too, or they would bring the round back offline (#1869).
        void forgetSavedRound(user.id, id)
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

  // Signal coming back while Home is open: read again, so "No signal." or a
  // saved list doesn't wait for the next visit (as the Rounds tab, #1856). A
  // fresh token never sets `authOffline`, so that flag alone can't say it.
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

  // Focus effect, not a mount effect: router.replace('/(app)') after a
  // delete can land on an already-mounted home instance, and a mount-only
  // fetch then keeps showing the deleted round until the app restarts —
  // the user swipe-deletes a ghost that's already gone server-side (#705).
  // Same pattern as useActiveRound's banner query directly above.
  useFocusEffect(
    useCallback(() => {
      if (!user) return
      let active = true
      // Set once the server answers, so a late saved copy never replaces it.
      let freshProfile = false
      let freshRounds = false
      // The profile and rounds this phone last saw, drawn at once so Home is
      // never blank while a slow or failing read runs (#1869).
      void readCache<Profile>(offlineKeys.homeProfile(user.id)).then((saved) => {
        if (active && !freshProfile && saved) setProfile(saved)
      })
      const savedRounds = readCache<RecentRound[]>(offlineKeys.homeRounds(user.id)).then((saved) => {
        if (active && !freshRounds && saved) {
          setRounds(saved)
          setRoundsLoading(false)
        }
        return saved
      })
      const noSignal = () =>
        void savedRounds.then((saved) => {
          if (active && !freshRounds && !saved) setOffline(true)
        })
      void noNetwork().then((none) => {
        if (none) noSignal()
      })
      // Signed in from the stored session (#1005): every request would first
      // wait out auth-js's failed refresh (~26 s), so the saved copy is all
      // there is. The effect runs again with signal once the refresh lands
      // and `authOffline` clears.
      if (authOffline) {
        noSignal()
        return () => {
          active = false
        }
      }
      getProfile(supabase, user.id).then(({ data, error }) => {
        if (!active) return
        if (error) {
          logReadError('[home/getProfile]', error)
          return
        }
        if (data) {
          freshProfile = true
          setProfile(data as unknown as Profile)
          setCached('home:profile', data)
          writeCache(offlineKeys.homeProfile(user.id), data)
        }
      })
      // 2× buffer so the stats can reach 20 whole rounds past any partials (#935).
      getRecentRounds(supabase, user.id, 40).then(({ data, error }) => {
        if (!active) return
        if (error) {
          logReadError('[home/getRecentRounds]', error)
          // Deliberately leave roundsLoading=true here (unless a saved list
          // drew) — a fetch error means we don't actually know the round
          // count, so keep the intro-tour gate suppressed (fail closed) rather
          // than risk a false zero-data trigger. No signal: the saved list
          // stands, never "No rounds yet".
          if (isNetworkFailure(error)) noSignal()
          else setOffline(false)
          return
        }
        freshRounds = true
        setOffline(false)
        if (data) {
          // Old rounds with no scored hole stay off Home (#1055).
          const kept = (data as RecentRound[]).filter((r) => !isStaleEmptyRound(r))
          const known = knownIds.current
          setFreshId(known ? (kept.find((r) => !known.has(r.id))?.id ?? null) : null)
          knownIds.current = new Set(kept.map((r) => r.id))
          setRounds(kept)
          setCached('home:rounds', kept)
          writeCache(offlineKeys.homeRounds(user.id), kept)
        }
        setRoundsLoading(false)
      })
      return () => {
        active = false
      }
    }, [user?.id, authOffline, reconnects]),
  )

  useFocusEffect(
    useCallback(() => {
      // The flag is per account: re-read when the signed-in user changes.
      if (!user) return
      let active = true
      introTourSeen(user.id).then((seen) => {
        if (active) setTourSeen(seen)
      })
      return () => {
        active = false
      }
    }, [user?.id]),
  )

  // A user with any round history (or a live round) is not a first-run user;
  // persist "seen" so deleting down to zero rounds can't re-trigger the intro
  // tour. This runs independently of the tourSeen read above, so it also
  // covers an existing user whose "seen" flag was never set (the flag is
  // brand-new — see autoShow comment below).
  useEffect(() => {
    if (user && (rounds.length > 0 || activeRound)) {
      setTourSeen(true)
      markIntroTourSeen(user.id)
    }
  }, [user?.id, rounds.length, activeRound])

  // Auto-show ONLY for a genuinely-new user: flag unseen AND a fully-LOADED
  // Home with zero rounds and no active round. Gating on the flag alone would
  // show the tour to the entire existing base (the flag is brand-new); and an
  // activeRound is excluded from the rounds list, so check it explicitly —
  // otherwise a mid-round user sees "Start a round" and orphans their
  // live round into a duplicate. Do NOT trigger before rounds load
  // (empty-initial-state != zero rounds), so require the loading flag false.
  const autoShow =
    tourSeen === false && !roundsLoading && rounds.length === 0 && activeRound === null
  // Replay (Task 6) navigates here with ?replayTour=1 and bypasses the
  // zero-data gate — an explicit request works for any user. `!pendingDelete`
  // keeps the tour Modal from co-presenting with the delete ConfirmDialog (#293).
  const showTour = !pendingDelete && (replayTour === '1' || autoShow)
  // Synchronous hide (recomputes showTour=false); markIntroTourSeen() persists
  // fire-and-forget, and clearing the replay param stops a re-focus re-firing it.
  const dismissTour = () => {
    setTourSeen(true)
    if (user) markIntroTourSeen(user.id)
    router.setParams({ replayTour: undefined })
  }

  useEffect(() => {
    if (user) syncPendingShots().catch(() => undefined)
  }, [user?.id])

  // The sync line re-counts on every return to Home and whenever a sync run
  // ends, so shots logged elsewhere show as waiting and a sync while Home is
  // open turns the line into "All shots synced" (#1632).
  useFocusEffect(
    useCallback(() => {
      if (!user) return
      let active = true
      const recount = () => {
        pendingCount(user.id)
          .then((n) => {
            if (active) setPending(n)
          })
          .catch(() => undefined)
      }
      recount()
      const sub = DeviceEventEmitter.addListener(SYNC_DONE_EVENT, recount)
      return () => {
        active = false
        sub.remove()
      }
    }, [user?.id]),
  )

  // The newest 20 whole rounds' summary, shared with the web Dashboard
  // (#1427): ended-early rounds stay out (#911), a missing SG category is not
  // counted, and a round with no SG is not a trend point.
  const summary = useMemo(() => homeSummary(rounds), [rounds])
  const wholeRounds = summary.whole
  // "14 rounds and 2 nines": 9-hole rounds count, apart from 18s (#1926).
  const covers = useMemo(() => wholeRoundsPhrase(wholeRounds), [wholeRounds])
  // The SG caption names only the rounds with SG, as the bars read (#1933).
  const sgCovers = useMemo(() => sgCoversPhrase(wholeRounds), [wholeRounds])
  const best = useMemo(() => bestRound(rounds, 20), [rounds])
  // x is an ordinal over the kept rounds, so the points sit evenly spaced.
  const trend = useMemo(() => summary.trend.map((t, i) => ({ x: i + 1, y: t.sg, date: t.date })), [summary])

  // The headline figures count up once a session, as on the web Dashboard, and
  // from the old value when a new round moves them (#1619).
  const avgShown = useCountUp(summary.avgScore, { delay: 240, onceKey: 'home-avg' })
  const sgShown = useCountUp(summary.totalSG, { delay: 300, onceKey: 'home-sg' })

  const firstName = profile?.username?.split(/\s+/)[0]
  const hour = new Date().getHours()
  const hello = `Good ${hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}`

  return (
    <PaperSurface style={{ flex: 1 }}>
      <IntroTour
        visible={showTour}
        onDismiss={dismissTour}
        onStartRound={() => {
          dismissTour()
          router.push('/(app)/round/new?mode=live')
        }}
      />
      <AppBar
        title="Home"
        right={
          // Profile left the tab bar for Play (#1535); this is its way in.
          <PressableTouch
            onPress={() => router.push('/(app)/profile')}
            accessibilityRole="button"
            accessibilityLabel="Profile"
            style={{ width: 44, height: 44, marginVertical: -12, marginRight: -10, alignItems: 'center', justifyContent: 'center' }}
          >
            <MaterialCommunityIcons name="account-circle-outline" color="#F2EEE5" size={26} />
          </PressableTouch>
        }
      />
      <ScrollView ref={scrollRef} contentContainerStyle={{ padding: 18, paddingBottom: 40 }}>
        <Entrance index={0}>
        <Text
          style={[
            TYPE.serif,
            {
              color: '#1C211C',
              fontSize: 28,
              // 32 cut the italic g's tail on Android; 34 as onboarding.
              lineHeight: 34,
              marginBottom: 6,
            },
          ]}
        >
          {firstName ? `${hello}, ${firstName}.` : `${hello}.`}
        </Text>
        <Text style={[TYPE.body, { color: '#5C6356', fontSize: 14, marginBottom: 10 }]}>
          {/* No full rounds: the empty card says it, so it's said once (as web, #1937). */}
          {[
            roundsLoading ? (offline ? 'Offline' : null) : wholeRounds.length === 0 ? null : `Last ${covers}`,
            profile?.handicap_index != null ? `Handicap ${formatHandicapIndex(profile.handicap_index)}` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        <Pressable onPress={scrollToLearn} hitSlop={6} style={{ marginBottom: 22 }}>
          <Text style={[TYPE.bodyItalic, { color: P.inkDim, fontSize: 13 }]}>
            ↓ New to a stat? The yardage book's at the bottom.
          </Text>
        </Pressable>
        </Entrance>

        {summary.finding != null && (
          <Entrance index={1}>
            <FindingLede text={summary.finding} />
          </Entrance>
        )}

        <Entrance index={2}>
          {slotHeld ? (
            <View
              style={{ opacity: 0 }}
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <StartLiveRoundCTA />
              <LogPastRoundCTA />
            </View>
          ) : (
            // Fades in when it lands (Entrance: no motion under Reduce Motion).
            <Entrance>
              {activeRound ? <ResumeRoundBanner round={activeRound} /> : <StartLiveRoundCTA />}
              <LogPastRoundCTA />
            </Entrance>
          )}
        </Entrance>

        {/* Everything under the slot waits for it: the Resume banner is taller
            than Start (and its height follows the course name), so whatever
            drew below the held slot would drop when Resume lands (#1802). */}
        {!slotHeld && (
        <>
        {wholeRounds.length > 0 && (
          <Entrance index={3}>
            <View style={{ flexDirection: 'row', gap: 12, marginBottom: summary.nine ? 8 : 28 }}>
              <StatTile style={{ flex: 1 }} label="Average score" value={avgShown != null ? avgShown.toFixed(1) : '—'} />
              <StatTile
                style={{ flex: 1 }}
                label="Strokes gained"
                value={sgShown == null ? '—' : formatSG(sgShown)}
                valueColor={summary.totalSG == null ? P.ink : summary.totalSG > 0 ? P.forest : summary.totalSG < 0 ? P.neg : P.ink}
              />
            </View>
            {/* 18-hole rounds only in the tile; the 9s' own average beside it (#1926). */}
            {summary.nine && (
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13, marginBottom: 28 }]}>
                {nineHoleAverageLine(summary.nine)}
              </Text>
            )}
          </Entrance>
        )}

        <SyncLine pending={pending} />

        <Entrance index={4}>
        {roundsLoading ? (
          offline && (
            <PaperTile style={{ marginBottom: 28 }} innerStyle={{ padding: 22 }}>
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 22 }]}>
                No signal.
              </Text>
              <Text
                maxFontSizeMultiplier={FONT_CAP}
                style={[TYPE.body, { color: P.inkDim, fontSize: 14, marginTop: 8, lineHeight: 20 }]}
              >
                Your rounds and strokes gained show here once you're back online. You can still start a round.
              </Text>
            </PaperTile>
          )
        ) : wholeRounds.length === 0 ? (
          <PaperTile style={{ marginBottom: 28 }} innerStyle={{ padding: 22 }}>
            <Text
              maxFontSizeMultiplier={FONT_CAP}
              style={[
                TYPE.serif,
                {
                  color: P.ink,
                  fontSize: 22,
                },
              ]}
            >
              {rounds.length === 0 ? 'No rounds yet.' : 'No full rounds yet.'}
            </Text>
            <Text
              maxFontSizeMultiplier={FONT_CAP}
              style={[
                TYPE.body,
                {
                  color: P.inkDim,
                  fontSize: 14,
                  marginTop: 8,
                  lineHeight: 20,
                },
              ]}
            >
              {rounds.length === 0
                ? 'Log your first round, or bring your history from another app, to start tracking strokes gained.'
                : 'Finish a full round to see your strokes gained.'}
            </Text>
            {/* The start-round actions sit above this tile; the import is
                the other way in for a player switching apps. */}
            {rounds.length === 0 && (
              <View style={{ marginTop: 10 }}>
                <ImportHistoryLink />
              </View>
            )}
          </PaperTile>
        ) : (
          <View style={{ marginBottom: 28 }}>
            <SGBreakdown areas={summary.areas} maxAbs={summary.maxAbs} covers={sgCovers} />
            <SGTrendChart data={trend} />
          </View>
        )}
        </Entrance>

        <Entrance index={5}>
          {!roundsLoading && <RecentRoundsList
            // Exclude the active round — it already shows as the Resume banner
            // above. Without this it renders in both places, so deleting it
            // clears both and reads as "deleted two rounds". (#639)
            rounds={rounds.filter((r) => r.id !== activeRound?.id)}
            onRequestDelete={(id, name) => setPendingDelete({ id, name })}
            best={best}
            freshId={freshId}
          />}
        </Entrance>

        <View
          onLayout={(e) => {
            learnYRef.current = e.nativeEvent.layout.y
          }}
        >
          <LearnPreview />
        </View>
        </>
        )}
      </ScrollView>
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
          if (pendingDelete) await handleDelete(pendingDelete.id)
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </PaperSurface>
  )
}

const SLOT_HOLD_MS = 1200

const TICK = pencilTick(5)

// One status line under the tiles while shots wait to sync (#1632). When the
// queue empties it says so with a pencil tick, holds 1.5 s, fades and folds
// away. Reduce Motion: the same words, no drawing and no fold.
function SyncLine({ pending }: { pending: number }) {
  const reduce = useReducedMotion()
  const last = useRef(pending)
  const [synced, setSynced] = useState(false)
  const [shown, setShown] = useState(pending > 0)
  const opacity = useSharedValue(1)
  const height = useSharedValue(-1)
  const measured = useSharedValue(0)
  useEffect(() => {
    const was = last.current
    last.current = pending
    if (pending > 0) {
      cancelAnimation(opacity)
      cancelAnimation(height)
      opacity.value = 1
      height.value = -1
      setSynced(false)
      setShown(true)
      return
    }
    if (was === 0) return
    setSynced(true)
    const hold = setTimeout(() => {
      if (reduce) return setShown(false)
      opacity.value = withTiming(0, { duration: 250 }, (done) => {
        if (!done) return
        height.value = measured.value
        height.value = withTiming(0, { duration: 200 }, (folded) => {
          if (folded) runOnJS(setShown)(false)
        })
      })
    }, 300 + 1500)
    return () => clearTimeout(hold)
  }, [pending, reduce, opacity, height, measured])
  // Always return height and overflow (#1847): Reanimated only sends the keys a
  // style returns, so a dropped key would leave the folded 0 on the view.
  const style = useAnimatedStyle(() =>
    height.value < 0
      ? { opacity: opacity.value, height: 'auto', overflow: 'visible' }
      : { opacity: opacity.value, height: height.value, overflow: 'hidden' },
  )
  if (!shown) return null
  return (
    <Animated.View style={style}>
      <View
        onLayout={(e) => {
          measured.value = e.nativeEvent.layout.height
        }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingBottom: 18 }}
      >
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: synced ? P.inkDim : P.warn, fontSize: 13 }]}>
          {synced ? 'All shots synced' : `${pending} shot${pending === 1 ? '' : 's'} waiting to sync`}
        </Text>
        {synced && <PencilDraw marks={TICK} width={16} height={16} viewBox="-8 -8 16 16" duration={300} />}
      </View>
    </Animated.View>
  )
}

const UNDERLINE = [{ m: pencilUnderline(), at: 0 }]
// Kept on one line, as the web keeps it nowrap, so one underline fits it.
const FINDING = /^(.*? costs you )(\d+(?:\.\d+)? strokes a round)(.*)$/

// The coach's line. When a part of the game costs strokes, the pencil
// underlines that figure (drawn over 380 ms, 500 ms in), as on the web
// Dashboard (#1619). RN can't place a mark under part of a Text, so two hidden
// copies measure where the figure ends and how wide it is.
function FindingLede({ text }: { text: string }) {
  const m = FINDING.exec(text)
  const figure = m ? m[2]!.replace(/ /g, '\u00A0') : ''
  const [end, setEnd] = useState<{ x: number; y: number } | null>(null)
  const [width, setWidth] = useState(0)
  const d = useMarkDraw(UNDERLINE, { delay: 500, duration: 380 })
  const style = [TYPE.serif, { color: P.ink, fontSize: 19, lineHeight: 25 }]
  if (!m) {
    return (
      <Text maxFontSizeMultiplier={FONT_CAP} style={[style, { marginBottom: 20 }]}>
        {text}
      </Text>
    )
  }
  return (
    <View style={{ marginBottom: 20 }}>
      <Text maxFontSizeMultiplier={FONT_CAP} style={style}>
        {m[1]}
        {figure}
        {m[3]}
      </Text>
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Text
          maxFontSizeMultiplier={FONT_CAP}
          style={style}
          onTextLayout={(e) => {
            const last = e.nativeEvent.lines[e.nativeEvent.lines.length - 1]
            if (last) setEnd({ x: last.x + last.width, y: last.y + last.height })
          }}
        >
          {m[1]}
          {figure}
        </Text>
        <Text
          maxFontSizeMultiplier={FONT_CAP}
          numberOfLines={1}
          style={[style, { position: 'absolute', alignSelf: 'flex-start' }]}
          onTextLayout={(e) => setWidth(e.nativeEvent.lines[0]?.width ?? 0)}
        >
          {figure}
        </Text>
      </View>
      {end != null && width > 0 && d ? (
        <Svg
          pointerEvents="none"
          width={width}
          height={7}
          viewBox="-15 -3.5 30 7"
          preserveAspectRatio="none"
          style={{ position: 'absolute', left: end.x - width, top: end.y - 5 }}
        >
          <Path d={d} fill={P.graphite} opacity={0.9} />
        </Svg>
      ) : null}
    </View>
  )
}

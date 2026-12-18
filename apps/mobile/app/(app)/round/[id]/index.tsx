import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated'
import { ActivityIndicator, Alert, DeviceEventEmitter, Pressable, StatusBar, Text, View } from 'react-native'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  formatToPar,
  stimpMeta,
  pickRoundFocus,
  resolveCourseTee,
  resolveHole,
  scoredTotals,
  selectNudgeDrills,
  shareCardModel,
  type CaptureMode,
  type ResolvedHole,
  formatPlayedDate,
  bestRound,
  withoutShot,
  practiceSkillLevel,
  belowShotsMessage,
  BELOW_SHOTS_ERROR_CODE,
} from '@oga/core'
import {
  deleteRound,
  getCourseTees,
  getDrills,
  getHoleTeesForCourse,
  getProfile,
  updateRound,
  upsertHoleScore,
} from '@oga/supabase'
import type { Database } from '@oga/supabase'
import { supabase, userMessage } from '../../../../lib/supabase'
import { forgetSavedRound, isNetworkFailure, offlineKeys, readCache } from '../../../../lib/offlineCache'
import { cachedResume, fetchResumeHole } from '../../../../hooks/useActiveRound'
import { askForStoreReviewOnce, completeRound } from '../../../../lib/completeRound'
import {
  clearScreenCache,
  getCached,
  setCached,
} from '../../../../lib/screenCache'
import { ShareChooser } from '../../../../components/round/share/ShareChooser'
import { RoundTeeSelector } from '../../../../components/round/RoundTeeSelector'
import { RoundCourseStimp } from '../../../../components/round/StimpField'
import { PastHoleShotsSheet } from '../../../../components/round/PastHoleShotsSheet'
import { PastRoundMap } from '../../../../components/round/PastRoundMap'
import { RoundScorecardTab, RoundTitle, UpdateSGKey, type SGStale } from '../../../../components/round/past/RoundScorecardTab'
import { RoundLoadError } from '../../../../components/round/past/RoundLoadError'
import type { LatLng } from '../../../../components/round/HoleMap'
import LiveRoundSession from '../../../../components/round/LiveRoundSession'
import { GreenFixCard } from '../../../../components/round/green/GreenRedraw'
import { CoachOverlay, CoachProvider, CoachTarget, useCoach } from '../../../../components/help/CoachMarks'
import { PAST_CARD_STEPS, PAST_STEPS } from '../../../../components/round/coachSteps'
import { ConfirmDialog } from '../../../../components/ui/ConfirmDialog'
import { Key, KeyText, PaperSurface, Rocker } from '../../../../components/paper/Paper'
import { Icon } from '../../../../components/paper/icons'
import { FONT_CAP, P } from '../../../../components/paper/tokens'
import { useAuth } from '../../../../hooks/useAuth'
import { useUnits } from '../../../../hooks/useUnits'
import { TYPE } from '../../../../lib/typography'
import { haptic } from '../../../../lib/haptics'

type RoundRow = Database['public']['Tables']['rounds']['Row']
type HoleRow = Database['public']['Tables']['holes']['Row']
type HoleScoreRow = Database['public']['Tables']['hole_scores']['Row']
type ShotRow = Database['public']['Tables']['shots']['Row']
type DrillRow = Database['public']['Tables']['drills']['Row']
type CourseTeeRow = Database['public']['Tables']['course_tees']['Row']
type HoleTeeRow = Database['public']['Tables']['hole_tees']['Row']
type CoursePlace = { city: string | null; state: string | null }

// Everything the summary view needs for a first paint, bundled under one
// `round:${id}` screen-cache key (#599).
interface RoundDetailCache {
  round: RoundRow
  courseName: string
  coursePlace: CoursePlace
  courseCenter: LatLng | null
  holes: HoleRow[]
  holeScores: HoleScoreRow[]
  shots: ShotRow[]
}

const ROUND_NOT_FOUND = 'Round not found'

// This route is a hidden Tabs screen (app/(app)/_layout.tsx), and tab screens
// stay mounted: opening another round only changes `id`, so every useState /
// useRef below would carry the previous round's tab, map hole, sheets and
// data over (#944). Keying on id remounts the screen per round.
export default function RoundIndex() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return <RoundScreen key={id} />
}

// Round entry route. Live (incomplete) rounds redirect into the hole
// flow; completed rounds render a read-only summary so a player viewing
// a past round from the home list isn't dropped back into the
// Mark-ball / Set-aim state machine.
function RoundScreen() {
  const { id, hole, mode } = useLocalSearchParams<{
    id: string
    hole?: string
    mode?: string
  }>()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  // Paper headers are cream in both themes, so the icons stay dark; the root's
  // `auto` would turn them white in dark mode. A pushed entry sits on top of
  // the root's (which only replaces itself in place), and this screen is a
  // Tabs screen that stays mounted, so push/pop on focus, not on mount.
  useFocusEffect(
    useCallback(() => {
      const entry = StatusBar.pushStackEntry({ barStyle: 'dark-content', animated: true })
      return () => StatusBar.popStackEntry(entry)
    }, []),
  )

  const [round, setRound] = useState<RoundRow | null>(null)
  const [holes, setHoles] = useState<HoleRow[]>([])
  const [holeScores, setHoleScores] = useState<HoleScoreRow[]>([])
  const [shots, setShotsLoaded] = useState<ShotRow[]>([])
  // The shots have loaded (cache or fetch), so a hole's count is known.
  const [shotsReady, setShotsReady] = useState(false)
  // What changed since strokes gained was worked out (#1703). Every setShots
  // below is a player's shot edit; loads go through setShotsLoaded.
  const [sgStale, setSgStale] = useState<SGStale>(null)
  const [sgUpdatedAt, setSgUpdatedAt] = useState(0)
  const setShots: typeof setShotsLoaded = useCallback((next) => {
    setSgStale('shots')
    setShotsLoaded(next)
  }, [])
  const holeScoresRef = useRef(holeScores)
  holeScoresRef.current = holeScores
  const [courseName, setCourseName] = useState<string>('Round')
  // The share card's dateline place (#1437).
  const [coursePlace, setCoursePlace] = useState<CoursePlace>({ city: null, state: null })
  const [courseCenter, setCourseCenter] = useState<LatLng | null>(null)
  // Played-tee detail for the share card (#562): rating/slope/yardage, matched
  // by tee id then colour (same match the web card uses) — resolveCourseTee
  // (@oga/core) is the shared version of that fallback.
  const [playedTee, setPlayedTee] = useState<CourseTeeRow | null>(null)
  // Per-tee hole overrides (yards/par/stroke_index/tee location) for the
  // resolved played tee — sparse, most courses have none yet. Fed into
  // PastRoundMap so the map/scorecard shows tee-specific data when present.
  const [holeTees, setHoleTees] = useState<HoleTeeRow[]>([])
  useEffect(() => {
    const courseId = round?.course_id
    if (!courseId) return
    let cancelled = false
    Promise.all([getCourseTees(supabase, courseId), getHoleTeesForCourse(supabase, courseId)]).then(
      ([teesRes, holeTeesRes]) => {
        if (cancelled) return
        // PostgREST resolves with { error } rather than rejecting; without
        // this the share card just lost its rating/slope silently (#620).
        const teeErr = teesRes.error ?? holeTeesRes.error
        // eslint-disable-next-line no-console
        if (teeErr) console.warn('[round/tees]', teeErr.message)
        const tee = resolveCourseTee(teesRes.data ?? [], round?.course_tee_id, round?.tee_color)
        setPlayedTee(tee)
        setHoleTees(holeTeesRes.data ?? [])
      },
    )
    return () => {
      cancelled = true
    }
  }, [round?.course_id, round?.course_tee_id, round?.tee_color])
  // Scorecard ⇄ Map tabs (#514): the scorecard edits scores/putts/details,
  // the map places ball + aim geometry. `mapHole` is the hole the map is
  // focused on; its prev/next nav drives it.
  const [view, setView] = useState<'scorecard' | 'map'>('scorecard')
  // The first body doesn't slide in; only a tab switch does (PST-20).
  const [tabMoved, setTabMoved] = useState(false)
  const [mapHole, setMapHole] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [redirectToLive, setRedirectToLive] = useState(false)
  const [resumeHole, setResumeHole] = useState<number | null>(null)
  // Bumped when the live session finalizes the round: re-runs the loader,
  // which now finds completed_at set and renders the summary (#909).
  const [loadSeq, setLoadSeq] = useState(0)
  const [deleting, setDeleting] = useState(false)
  const [savingSG, setSavingSG] = useState(false)
  // Selected hole for the read-only shots sheet. The sheet is the
  // entire past-round drill-down — we deliberately do NOT navigate
  // back into the live HoleScreen route on tap (mode=past would drop
  // the player into the place-ball state machine on a finalized round).
  const [shotsForHole, setShotsForHole] = useState<HoleRow | null>(null)
  // When the past-round map's "Edit this shot" opens the shots sheet, this
  // jumps it straight into that shot's editor (vs the shot list). Cleared on
  // close so the scorecard drill-down still opens to the list.
  const [editShotId, setEditShotId] = useState<string | null>(null)
  const { unit } = useUnits()
  const { user, offline } = useAuth()
  // "Today's focus" nudge data — fetched lazily, only when the round has a leak.
  const [nudgeFacilities, setNudgeFacilities] = useState<string[]>([])
  // null = not answered yet: the nudge holds the list's room meanwhile (#1816).
  const [nudgeDrills, setNudgeDrills] = useState<DrillRow[] | null>(null)
  // Captions the SG total ("vs a 14 handicap") and the map hero's expected
  // strokes; read off the same profile fetch.
  const [handicap, setHandicap] = useState<number | null>(null)
  // One paper confirm at a time — iOS presents one modal per presenter (#293).
  const [dialog, setDialog] = useState<'leave' | 'delete' | 'share' | null>(null)
  // Coach marks (#900), one set per tab: first-time tips open on their own,
  // "?" shows them all. Nothing while the shot sheet or a dialog is up.
  const coach = useCoach(shotsForHole || dialog ? null : view === 'map' ? PAST_STEPS : PAST_CARD_STEPS)

  useEffect(() => {
    if (!id) return
    let active = true
    // Reset per-round state up front so a previously-viewed round's error or
    // live-redirect can't leak onto the next one — e.g. after the active round
    // is deleted from the home list, the stale `error` would otherwise keep the
    // `if (error || !round)` guard tripped for every round opened afterward.
    // Seed from the screen cache when we have this round — instant render,
    // and the fetch below still runs and replaces everything (#599).
    // Unfinished rounds are never cached (they redirect to the live session).
    const cached = getCached<RoundDetailCache>(`round:${id}`)
    if (cached) {
      setRound(cached.round)
      setCourseName(cached.courseName)
      setCoursePlace(cached.coursePlace)
      setCourseCenter(cached.courseCenter)
      setHoles(cached.holes)
      setHoleScores(cached.holeScores)
      setShotsLoaded(cached.shots)
      setShotsReady(true)
      setLoading(false)
    } else {
      setShotsReady(false)
      setLoading(true)
    }
    setError(null)
    setRedirectToLive(false)
    let status: number | undefined
    // Offline (#993): a live round this device has loaded before reopens from
    // its cache (useHoleData hydrates the rest the same way).
    const reopenFromCache = async () => {
      if (!user || mode === 'past') return false
      const saved = await readCache<{ round: RoundRow }>(offlineKeys.round(user.id, id))
      const resumeAt = hole ? null : ((await cachedResume(user.id, id))?.hole ?? null) // where they left off (#1850)
      if (!active || !saved || saved.round.completed_at != null || saved.round.total_score != null) return false
      setRound(saved.round)
      setResumeHole(resumeAt)
      setRedirectToLive(true)
      return true
    }
    ;(async () => {
      try {
        // Signed in from the stored session (#1005): the fetch would first
        // wait out auth-js's failed refresh, so try the cache first.
        if (offline && (await reopenFromCache())) return
        // A deleted round returns null rather than throwing PGRST116 "cannot
        // coerce the result to a single JSON object".
        const { data: r, error: rErr, status: rStatus } = await supabase
          .from('rounds')
          .select('*, courses(name, city, state, lat, lng, facilities(name))')
          .eq('id', id)
          .maybeSingle()
        status = rStatus
        if (rErr || !r) throw rErr ?? new Error(ROUND_NOT_FOUND)
        if (!active) return
        const row = r as RoundRow & {
          courses?: {
            name: string | null
            city: string | null
            state: string | null
            lat: number | null
            lng: number | null
            facilities?: { name: string | null } | null
          } | null
        }
        setRound(row)
        setCourseName(
          row.courses?.facilities?.name
            ? `${row.courses.facilities.name} — ${row.courses.name}`
            : (row.courses?.name ?? 'Round'),
        )
        setCoursePlace({ city: row.courses?.city ?? null, state: row.courses?.state ?? null })
        setCourseCenter(
          row.courses?.lat != null && row.courses?.lng != null
            ? { lat: row.courses.lat, lng: row.courses.lng }
            : null,
        )
        // Only redirect into the live state machine for a round that is
        // genuinely unfinished: never finalized (completed_at null) AND has
        // no score yet. completed_at is the canonical finalized flag, so a
        // finalized round always opens the read-only tabbed view even if its
        // total_score is null. The total_score guard keeps seeded past rounds
        // (scored but no completed_at) out of the live map too; the
        // `mode !== 'past'` guard covers the past-logger creation race.
        const unfinished = row.completed_at == null && row.total_score == null
        if (unfinished && mode !== 'past') {
          // No ?hole= (rounds list, deep link): open where the player left
          // off, same pick as the Home banner (#324).
          const resumeAt = hole ? null : await fetchResumeHole(row.id, row.hole_count)
          if (active) {
            setResumeHole(resumeAt)
            setRedirectToLive(true)
          }
          return
        }
        const [hRes, hsRes] = await Promise.all([
          supabase
            .from('holes')
            .select('*')
            .eq('course_id', row.course_id)
            .order('number'),
          supabase.from('hole_scores').select('*').eq('round_id', row.id),
        ])
        if (!active) return
        if (hRes.error) throw hRes.error
        if (hsRes.error) throw hsRes.error
        setHoles(hRes.data ?? [])
        setHoleScores(hsRes.data ?? [])
        // Shots are fetched in the useFocusEffect below — re-focus
        // after an end-round (when pending shots are still syncing
        // via fire-and-forget background sync) self-heals the count.
        // See #246.
      } catch (err) {
        if (!active) return
        if (isNetworkFailure(err, status) && (await reopenFromCache())) return
        if (!active) return
        setError((err as Error).message)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [id, loadSeq])

  // "Today's focus" nudge (parity with web RoundSummary). No react-query on
  // mobile — gate the profile + drills fetch by hand, like web's
  // useProfile→useDrills.
  useEffect(() => {
    if (!round || round.total_score == null || !user) return
    const focus = pickRoundFocus(round)
    let active = true
    ;(async () => {
      try {
        const { data: profile, error: pErr } = await getProfile(supabase, user.id)
        if (!active || pErr || !profile) return
        setHandicap(
          (profile as { handicap_index?: number | null }).handicap_index ?? null,
        )
        if (!focus) return
        setNudgeFacilities(profile.facilities ?? [])
        const { data: drills, error: dErr } = await getDrills(supabase, {
          category: focus.category,
          skillLevel: profile.skill_level ? practiceSkillLevel(profile.skill_level) : undefined,
        })
        if (active && !dErr) setNudgeDrills(drills ?? [])
      } finally {
        // Any failure drops the held room rather than leave a gap.
        if (active) setNudgeDrills((cur) => cur ?? [])
      }
    })()
    return () => {
      active = false
    }
  }, [round, user?.id])

  // Hooks must run unconditionally before any branch return — these
  // memos are needed by the read-only summary path below, but lifting
  // them above the redirectToLive early-return keeps render-1 (loading)
  // and render-2 (live-session mount) on the same hook count.
  const scoresByHoleId = useMemo(
    () => new Map(holeScores.map((hs) => [hs.hole_id, hs])),
    [holeScores],
  )
  // A round stored with fewer holes than the course has rows (a 6 on an
  // 18-hole course, #727) shows only its own.
  const storedHoleCount = round?.hole_count ?? null
  const sortedHoles = useMemo(
    () =>
      holes
        .filter((h) => storedHoleCount == null || h.number <= storedHoleCount)
        .sort((a, b) => a.number - b.number),
    [holes, storedHoleCount],
  )
  // Each hole as played: par for the played tee's hole_tees row with the
  // round's per-hole override (hole_scores.par) on top.
  const resolvedHoleByNumber = useMemo(() => {
    const m = new Map<number, ResolvedHole>()
    for (const h of sortedHoles) {
      const teeOverride =
        holeTees.find((ht) => ht.hole_id === h.id && ht.course_tee_id === playedTee?.id) ?? null
      const hs = scoresByHoleId.get(h.id)
      m.set(h.number, resolveHole(h, teeOverride, { par: hs?.par, stroke_index: hs?.stroke_index }))
    }
    return m
  }, [sortedHoles, holeTees, playedTee?.id, scoresByHoleId])
  // Per-hole shot counts for the scorecard "Shots" affordance. Every row
  // is tappable now that the scorecard is editable (#514) — the count just
  // distinguishes "N shots →" from "+ add →".
  const holeScoreShotCount = useMemo(() => {
    const m = new Map<string, number>()
    for (const s of shots) m.set(s.hole_score_id, (m.get(s.hole_score_id) ?? 0) + 1)
    return m
  }, [shots])
  // Shots grouped by hole_score_id, built once — the scorecard's FIR/GIR
  // fallback reads this O(1) per row instead of filtering the full `shots`
  // array per hole (was O(shots×holes) in the render body).
  const shotsByHoleScoreId = useMemo(() => {
    const m = new Map<string, ShotRow[]>()
    for (const s of shots) {
      const arr = m.get(s.hole_score_id)
      if (arr) arr.push(s)
      else m.set(s.hole_score_id, [s])
    }
    return m
  }, [shots])

  // Refetch shots on screen focus. The end-round write order is:
  // total_score + hole_scores first, then pending shot inserts trickle
  // into the `shots` table via background sync. A player who reaches
  // this screen mid-sync sees the totals row diverge from the per-hole
  // drill-down sheet until a refetch. Initial mount fires this once
  // (after holeScores populates and the callback identity changes),
  // and every subsequent focus refires — so the common path
  // (end-round → home → back to scorecard) self-heals. See #246.
  useFocusEffect(
    useCallback(() => {
      if (holeScores.length === 0) return
      let active = true
      const holeScoreIds = holeScores.map((hs) => hs.id)
      supabase
        .from('shots')
        .select('*')
        .in('hole_score_id', holeScoreIds)
        .order('shot_number')
        .then(({ data, error }) => {
          if (!active || error) return
          setShotsLoaded(data ?? [])
          setShotsReady(true)
        })
      return () => {
        active = false
      }
    }, [holeScores]),
  )

  // Mirror the settled screen state into the cache — covers both the fetch
  // AND local edits (scorecard/sheet mutations setState here), so a revisit
  // seeds post-edit data instead of a stale flash (#599).
  useEffect(() => {
    if (!id || loading || error || redirectToLive || !round) return
    setCached(`round:${id}`, {
      round,
      courseName,
      coursePlace,
      courseCenter,
      holes,
      holeScores,
      shots,
    } satisfies RoundDetailCache)
  }, [
    id,
    loading,
    error,
    redirectToLive,
    round,
    courseName,
    coursePlace,
    courseCenter,
    holes,
    holeScores,
    shots,
  ])

  // Stable across renders — passing an inline arrow caused
  // LiveRoundSession's onHoleChange-keyed effect to re-fire on every
  // parent render, looping with router.setParams.
  const syncHoleToUrl = useCallback(
    (next: number) => router.setParams({ hole: String(next) }),
    [router],
  )
  const onRoundCompleted = useCallback(() => setLoadSeq((n) => n + 1), [])
  // This round deleted from Home / the rounds list while this screen is still
  // mounted behind it: reload, so the loader finds nothing and the live
  // session (and its GPS listener) unmounts (#613).
  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('oga:roundDeleted', (deleted: string) => {
      if (deleted === id) setLoadSeq((n) => n + 1)
    })
    return () => sub.remove()
  }, [id])

  // In-progress rounds mount the live session here — the path-segmented
  // hole route is deprecated, see #264. holeNumber is component state
  // inside LiveRoundSession; the ?hole= search param is just the URL
  // mirror so a deep-link / refresh lands on the right hole.
  if (redirectToLive && id) {
    const initialHole = (() => {
      const n = Number(hole)
      return Number.isFinite(n) && n >= 1 && n <= 18 ? n : (resumeHole ?? 1)
    })()
    return (
      <LiveRoundSession
        roundId={id}
        initialHoleNumber={initialHole}
        // Past entry no longer routes here (#514) — the redirect above is
        // gated on `mode !== 'past'`, so this branch is always a live round.
        // The LiveRoundSession `mode`/isPastMode plumbing is now dead and can
        // be removed in a follow-up cleanup.
        mode="live"
        captureMode={(round?.capture_mode ?? 'track_patterns') as CaptureMode}
        onHoleChange={syncHoleToUrl}
        onRoundCompleted={onRoundCompleted}
      />
    )
  }

  if (loading) {
    return (
      <PaperSurface style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={P.forest} />
      </PaperSurface>
    )
  }
  if (error || !round) {
    return (
      <RoundLoadError
        notFound={error == null || error === ROUND_NOT_FOUND}
        onRetry={() => setLoadSeq((n) => n + 1)}
        onLeave={() => router.replace('/(app)')}
      />
    )
  }

  // Leaving a not-yet-finalized round (completed_at null) warns first and
  // points the player at where to resume it — a logged-but-unfinished past
  // round otherwise looks like a finished "0" round in the list (#514 QA).
  function handleLeave() {
    if (round && round.completed_at == null) {
      setDialog('leave')
      return
    }
    router.replace('/(app)')
  }

  // Delete the whole round. Mirrors web RoundHeader's Delete (RLS-gated
  // on user_id via deleteRound). No "End round early" here — this is the
  // past-round / review surface, not the live tracker (#514).
  async function confirmDelete() {
    if (!round || !user || deleting) return
    setDeleting(true)
    try {
      const { error: delErr } = await deleteRound(supabase, round.id, user.id)
      if (delErr) throw delErr
      // Wipe ALL cached screens — home/list/detail caches would
      // resurrect the deleted round as a ghost (#705 redux); so would Home's saved list (#1869).
      clearScreenCache()
      await forgetSavedRound(user.id, round.id)
      setDialog(null)
      router.replace('/(app)')
    } catch (e) {
      // Reset so the `deleting` guard can't wedge the button on retry; say why.
      setDeleting(false)
      setDialog(null)
      Alert.alert('Delete failed', userMessage(e))
    }
  }

  // Save SG / finalize (#514). Mirrors web's "Save SG + finalize" — runs
  // the same completeRound pass the live End-round uses: computes per-hole +
  // round SG from the placed shots and writes totals back. Safe to re-run
  // (it's idempotent over the current DB state), so editing then re-saving
  // recomputes. completeRound's pending-shot sync is a no-op for past rounds
  // (they write straight to Supabase, never the local queue).
  async function handleSaveSG() {
    if (!round || !user || savingSG) return
    setSavingSG(true)
    try {
      const { data: profile } = await getProfile(supabase, user.id)
      const handicap =
        (profile as { handicap_index?: number | null } | null)?.handicap_index ??
        null
      await completeRound({
        roundId: round.id,
        courseId: round.course_id,
        userId: user.id,
        handicap,
      })
      // Refetch round + hole_scores so the SG breakdown + totals reflect the
      // computed values without leaving the screen.
      const [rRes, hsRes] = await Promise.all([
        supabase
          .from('rounds')
          .select('*, courses(name, lat, lng, facilities(name))')
          .eq('id', round.id)
          .maybeSingle(),
        supabase.from('hole_scores').select('*').eq('round_id', round.id),
      ])
      if (rRes.data) {
        const saved = rRes.data as RoundRow & {
          courses?: { name: string | null } | null
        }
        setRound(saved)
      }
      if (hsRes.data) setHoleScores(hsRes.data)
      setSgStale(null)
      setSgUpdatedAt(Date.now())
      // A past round just ended (or was re-saved): same once-only review ask.
      void askForStoreReviewOnce(user.id)
    } catch (err) {
      Alert.alert('Could not update strokes gained', (err as Error).message)
    } finally {
      setSavingSG(false)
    }
  }

  // Inline scorecard edits (#514). Upsert the hole_score, patch local
  // state, and keep rounds.total_score in sync so the Total header + the
  // home list reflect the running score without a Save-SG round trip.
  // total_score stays non-null (sentinel preserved) so routing never
  // regresses to the live map.
  async function persistHoleScore(
    holeId: string,
    patch: { score?: number; putts?: number | null },
  ): Promise<boolean> {
    if (!round || !user) return false
    const existing = scoresByHoleId.get(holeId)
    const { data, error: hsErr } = await upsertHoleScore(supabase, {
      round_id: round.id,
      hole_id: holeId,
      score: patch.score ?? existing?.score ?? 0,
      ...(patch.putts !== undefined ? { putts: patch.putts } : {}),
    })
    if (hsErr || !data) {
      if (hsErr?.code === BELOW_SHOTS_ERROR_CODE) Alert.alert('Score not saved', belowShotsMessage())
      else Alert.alert('Save failed', hsErr ? userMessage(hsErr) : 'Could not save score')
      return false
    }
    const updatedRow = data as HoleScoreRow
    const nextList = (() => {
      const idx = holeScores.findIndex((hs) => hs.hole_id === holeId)
      if (idx === -1) return [...holeScores, updatedRow]
      const n = holeScores.slice()
      n[idx] = updatedRow
      return n
    })()
    setHoleScores(nextList)
    setSgStale((k) => k ?? 'scores')
    // Putts edits don't move the total, so skip the round write for those.
    if (patch.score !== undefined) return writeRoundTotal(nextList)
    return true
  }

  // Recompute rounds.total_score from the entered scores, for the Scorecard's
  // inline edits and the Map's shot edits alike (#1810).
  async function writeRoundTotal(list: readonly HoleScoreRow[]): Promise<boolean> {
    if (!round || !user) return false
    const byHole = new Map(list.map((hs) => [hs.hole_id, hs]))
    const total = scoredTotals(
      sortedHoles.map((h) => ({
        score: byHole.get(h.id)?.score,
        par: resolvedHoleByNumber.get(h.number)?.par ?? h.par,
      })),
    ).score
    // Write first, then reflect locally — an optimistic setRound here left
    // the header total contradicting the DB with no rollback on failure.
    const { error } = await updateRound(supabase, round.id, { total_score: total }, user.id)
    if (error) {
      Alert.alert('Save failed', error.message)
      return false
    }
    setRound((prev) => (prev ? { ...prev, total_score: total } : prev))
    return true
  }

  // A hole score the Map wrote (a shot placed or removed, or the pin moved).
  // Read through a ref: a removal reports back after its 5 s undo and the
  // delete, by which time this render's holeScores may be stale.
  function applyMapHoleScore(hs: HoleScoreRow) {
    const prev = holeScoresRef.current
    const next = prev.some((x) => x.id === hs.id) ? prev.map((x) => (x.id === hs.id ? hs : x)) : [...prev, hs]
    holeScoresRef.current = next
    setHoleScores(next)
    if (prev.find((x) => x.id === hs.id)?.score !== hs.score) void writeRoundTotal(next)
  }

  const focus = pickRoundFocus(round)
  // null when no hole is scored: then there's nothing to share.
  const shareModel = shareCardModel({
    round,
    course: { name: courseName, ...coursePlace },
    tee: playedTee,
    handicapIndex: handicap,
    holes: sortedHoles.map((h) => ({
      number: h.number,
      par: resolvedHoleByNumber.get(h.number)?.par ?? h.par,
      score: scoresByHoleId.get(h.id) ?? null,
    })),
  })

  const totals = scoredTotals(
    sortedHoles.map((h) => ({
      score: scoresByHoleId.get(h.id)?.score,
      par: resolvedHoleByNumber.get(h.number)?.par ?? h.par,
    })),
  )

  // "Fri, Sep 25", as the web round header prints it (#1732).
  const dateLabel = formatPlayedDate(round.played_at, 'header')
  // Best of the player's last 20, from the lists this phone last loaded; no
  // list loaded, no stamp (#1723).
  const best = bestRound(getCached<Parameters<typeof bestRound>[0]>('roundsList') ?? getCached('home:rounds') ?? [], 20)

  return (
    <CoachProvider>
    <PaperSurface style={{ flex: 1 }}>
      {/* Round header (#611 §19.1), above both tabs. On the Map tab it runs
          on into PastRoundMap's hole block, which draws the rule under both. */}
      <View
        style={{
          paddingTop: insets.top,
          borderBottomWidth: view === 'scorecard' ? 1 : 0,
          borderColor: P.ink,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingRight: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to Home"
            onPress={handleLeave}
            style={{ width: 44, height: 44, marginLeft: 2, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon.back size={24} />
          </Pressable>
          <View style={{ flex: 1, minWidth: 0, paddingLeft: 4, paddingRight: 8 }}>
            <RoundTitle name={courseName} size={view === 'map' ? 18 : 20} />
            {/* PST-08: the Map tab keeps one line; the Scorecard tab and the hole
                block carry the date and score there. */}
            <CollapseLines open={view === 'scorecard'}>
            {/* Date on its own line: at 360 dp the text column beside Share and ?
                is ~155 dp, which "Mon 9 Nov · 3 of 18 holes · 14 (+2)" overran.
                "Stimp 11" wraps whole to a second line rather than truncating. */}
            <Text maxFontSizeMultiplier={FONT_CAP} numberOfLines={2} style={[TYPE.body, { fontSize: 13, color: P.ink }]}>
              {dateLabel}{round.green_stimp != null ? ` · ${stimpMeta(round.green_stimp)!.replace(' ', '\u00a0')}` : ''}
            </Text>
            {sortedHoles.length > 0 && (
              <Text maxFontSizeMultiplier={FONT_CAP} numberOfLines={1} style={[TYPE.body, { fontSize: 13, color: P.ink }]}>
                {round.tee_color ? `${round.tee_color.charAt(0).toUpperCase()}${round.tee_color.slice(1)} tees · ` : ''}
                {totals.holesPlayed === sortedHoles.length
                  ? `${sortedHoles.length} holes`
                  : `${totals.holesPlayed} of ${sortedHoles.length} holes`}
                {/* The Scorecard tab's hero carries the score (#1717). */}
                {view === 'map' && totals.holesPlayed > 0 && (
                  <>
                    {' · '}
                    <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 15 }]}>{totals.score}</Text> ({formatToPar(totals.toPar)})
                  </>
                )}
              </Text>
            )}
            </CollapseLines>
          </View>
          {shareModel && (
            <Key
              accessibilityLabel="Share round"
              onPress={() => setDialog('share')}
              faceStyle={{ minHeight: 44, paddingHorizontal: 10, flexDirection: 'row', gap: 6 }}
            >
              <Icon.share size={18} color={P.ink} />
              <KeyText>Share</KeyText>
            </Key>
          )}
          <Key accessibilityLabel="What's on this screen" onPress={coach.openHelp} style={{ marginLeft: 8 }} faceStyle={{ width: 44, minHeight: 44 }}>
            <Text maxFontSizeMultiplier={1} style={[TYPE.serif, { fontSize: 20, lineHeight: 24, color: P.ink }]}>{'?\u2009'}</Text>
          </Key>
        </View>
        <CoachTarget id="past.tabs" style={{ marginTop: 2, marginHorizontal: 12, marginBottom: 13 }}>
          <Rocker
            options={[
              { value: 'scorecard', label: 'Scorecard' },
              { value: 'map', label: 'Map' },
            ]}
            value={view}
            onChange={(v) => {
              if (!v || v === view) return
              haptic('toggleOn')
              setTabMoved(true)
              setView(v)
            }}
          />
        </CoachTarget>
      </View>

      {view === 'scorecard' && (
        <TabBody key="scorecard" dir={-1} animate={tabMoved}>
        <RoundScorecardTab
          round={round}
          courseName={courseName}
          holes={sortedHoles}
          scoresByHoleId={scoresByHoleId}
          shotCountByHoleScoreId={holeScoreShotCount}
          // No hole scores: no shots to wait for.
          shotsReady={shotsReady || holeScores.length === 0}
          shotsByHoleScoreId={shotsByHoleScoreId}
          resolvedHoleByNumber={resolvedHoleByNumber}
          totals={totals}
          handicap={handicap}
          bestOf={best?.id === round.id ? best.of : undefined}
          focus={focus}
          drills={focus && nudgeDrills ? selectNudgeDrills(nudgeDrills, nudgeFacilities) : null}
          onCommit={persistHoleScore}
          sgUpdatedAt={sgUpdatedAt}
          banner={user && <CoachTarget id="past.fix"><GreenFixCard userId={user.id} roundId={round.id} /></CoachTarget>}
          onOpenShots={(h) => {
            setShotsForHole(h)
            // The empty sheet points to the Map tab — open it on this hole (#918).
            setMapHole(h.number)
          }}
        >
          {user && (
            <RoundTeeSelector
              courseId={round.course_id}
              roundId={round.id}
              userId={user.id}
              currentTeeId={round.course_tee_id}
              tee={playedTee}
              differential={round.score_differential}
              onChange={(tee) => setRound((r) => (r ? { ...r, course_tee_id: tee.id, tee_color: tee.color } : r))}
            />
          )}
          {user && <RoundCourseStimp roundId={round.id} userId={user.id} value={round.green_stimp} onSaved={(v) => setRound((r) => (r ? { ...r, green_stimp: v } : r))} />}

          <UpdateSGKey busy={savingSG} stale={round.sg_total == null ? null : sgStale} updatedAt={sgUpdatedAt} onPress={handleSaveSG} />

          <Key
            accessibilityLabel="Delete round"
            onPress={() => !deleting && user && setDialog('delete')}
            disabled={deleting}
            style={{ marginTop: 14, alignSelf: 'flex-start' }}
            faceStyle={{ minHeight: 44, paddingHorizontal: 14 }}
          >
            <KeyText disabled={deleting} style={deleting ? undefined : { color: P.neg }}>
              {deleting ? 'Deleting…' : 'Delete round'}
            </KeyText>
          </Key>
        </RoundScorecardTab>
        </TabBody>
      )}

      {view === 'map' && round && user && (
        <TabBody key="map" dir={1} animate={tabMoved}>
        <PastRoundMap
          roundId={round.id}
          userId={user.id}
          completed={round.completed_at != null}
          holes={sortedHoles}
          holeScores={holeScores}
          holeTees={holeTees}
          resolvedCourseTeeId={playedTee?.id ?? null}
          shots={shots}
          unit={unit}
          courseCenter={courseCenter}
          holeNumber={mapHole}
          handicap={handicap}
          onHoleChange={setMapHole}
          onEditShot={(shotId) => {
            const hole = sortedHoles.find((h) => h.number === mapHole)
            if (hole) {
              setEditShotId(shotId)
              setShotsForHole(hole)
            }
          }}
          onShotUpserted={(s) =>
            setShots((prev) => {
              const i = prev.findIndex((x) => x.id === s.id)
              if (i === -1) return [...prev, s]
              const n = prev.slice()
              n[i] = s
              return n
            })
          }
          // As delete_shot leaves them: the later shots renumbered.
          onShotRemoved={(shotId) => setShots((prev) => withoutShot(prev, shotId))}
          onHoleScoreChanged={applyMapHoleScore}
        />
        </TabBody>
      )}
      <PastHoleShotsSheet
        visible={shotsForHole != null}
        holeNumber={shotsForHole?.number ?? null}
        par={shotsForHole?.par ?? null}
        shots={shotsForHole ? shotsByHoleScoreId.get(scoresByHoleId.get(shotsForHole.id)?.id ?? '') ?? [] : []}
        green={shotsForHole && scoresByHoleId.get(shotsForHole.id) ? { holeScore: scoresByHoleId.get(shotsForHole.id)!, courseStimp: round.green_stimp, onSaved: (v) => setHoleScores((p) => p.map((h) => (h.hole_id === shotsForHole.id ? { ...h, green_stimp: v } : h))) } : null}
        unit={unit}
        initialShotId={editShotId}
        onClose={() => {
          setShotsForHole(null)
          setEditShotId(null)
        }}
        onShotUpdated={(updated) =>
          setShots((prev) => prev.map((s) => (s.id === updated.id ? updated : s)))
        }
      />
      <ConfirmDialog
        visible={dialog === 'leave'}
        title="Leave this round?"
        message="It isn't finished. Your scores and shots are saved — resume it anytime from Recent rounds on the Home screen."
        cancelLabel="Keep logging"
        confirmLabel="Leave"
        destructive
        onConfirm={() => {
          setDialog(null)
          router.replace('/(app)')
        }}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        visible={dialog === 'delete'}
        title="Delete round?"
        message="This permanently removes the round and all its shots."
        confirmLabel="Delete"
        destructive
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDialog(null)}
      />
      {shareModel && <ShareChooser model={shareModel} visible={dialog === 'share'} onClose={() => setDialog(null)} />}
      <CoachOverlay steps={coach.steps} onClose={coach.close} />
    </PaperSurface>
    </CoachProvider>
  )
}

// A tab's body after a switch (PST-20): 16 dp in from the rocker side
// (Scorecard left, Map right) with a 180 ms fade. Reduce Motion: 120 ms fade.
function TabBody({ dir, animate, children }: { dir: 1 | -1; animate: boolean; children: ReactNode }) {
  const reduce = useReducedMotion()
  const o = useSharedValue(animate ? 0 : 1)
  const x = useSharedValue(animate && !reduce ? dir * 16 : 0)
  useEffect(() => {
    if (!animate) return
    o.value = withTiming(1, { duration: reduce ? 120 : 180 })
    x.value = withTiming(0, { duration: 180, easing: Easing.out(Easing.cubic) })
    // Mount only: a later prop change must not replay it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const style = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ translateX: x.value }] }))
  return (
    <Animated.View collapsable={false} style={[{ flex: 1 }, style]}>
      {children}
    </Animated.View>
  )
}

// Lines that fold away (height 220 ms, out-quad) instead of jumping, so the
// map below slides up. Reduce Motion: instant. Once measured, the lines sit
// absolutely inside the clip, so the folded (0 dp) box can't squeeze them and
// report a 0 height that would keep them folded on the way back.
function CollapseLines({ open, children }: { open: boolean; children: ReactNode }) {
  const reduce = useReducedMotion()
  const [h, setH] = useState(0)
  const p = useSharedValue(open ? 1 : 0)
  useEffect(() => {
    if (reduce) {
      p.value = open ? 1 : 0
      return
    }
    // Started two frames on, as RollSwap does: the tab change mounts the
    // Scorecard tab in the same commit, and on Android that mount holds the
    // main thread (where Reanimated animates) past 220 ms, so an unfold
    // started at once came out as a one-frame cut. A JS frame callback only
    // fires once the main thread has drawn a frame.
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        p.value = withTiming(open ? 1 : 0, { duration: 220, easing: Easing.out(Easing.quad) })
      })
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [open, reduce, p])
  const style = useAnimatedStyle(() => (h > 0 ? { height: h * p.value, opacity: p.value } : { opacity: p.value }))
  return (
    <Animated.View style={[{ overflow: 'hidden' }, style]} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'} accessibilityElementsHidden={!open}>
      <View
        style={h > 0 ? { position: 'absolute', top: 0, left: 0, right: 0 } : undefined}
        onLayout={(e) => {
          const next = e.nativeEvent.layout.height
          if (next > 0) setH(next)
        }}
      >
        {children}
      </View>
    </Animated.View>
  )
}


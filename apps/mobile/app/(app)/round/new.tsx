import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Location from 'expo-location'
import { locationManager } from '@rnmapbox/maps'
import {
  formatLocation,
  getOpenGolfApiCourse,
  isProbableSameCourse,
  MAY_BE_CLOSED,
  resolveFacilityResults,
  searchOpenGolfApi,
  splitMayBeClosed,
  type CaptureMode,
  type OpenGolfApiSearchResult,
} from '@oga/core'
import {
  createCourse,
  createHoles,
  createRound,
  deleteRound,
  getCourseByExternalId,
  getFacilitiesByIds,
  getFacilityUnits,
  searchCourses,
  searchFacilities,
  upsertCourseTees,
} from '@oga/supabase'
import type { Database } from '@oga/supabase'
import { supabase } from '../../../lib/supabase'
import { useAuth } from '../../../hooks/useAuth'
import { TYPE } from '../../../lib/typography'
import { ManualCourseForm } from '../../../components/round/new/ManualCourseForm'
import { RoundSetupStep } from '../../../components/round/new/RoundSetupStep'
import { CourseResultRow, NearYou } from '../../../components/round/new/CourseResultRow'
import { META } from '../../../components/round/new/styles'
import { PressableTouch } from '../../../components/ui/PressableTouch'
import { Key, KeyText, PaperSurface } from '../../../components/paper/Paper'
import { SectionHead } from '../../../components/paper/Section'
import { FONT_CAP, P, R } from '../../../components/paper/tokens'

type CourseRow = Database['public']['Tables']['courses']['Row']
type FacilityRow = Database['public']['Tables']['facilities']['Row']
type HoleInsert = Database['public']['Tables']['holes']['Insert']

const ROW_TITLE: import('react-native').TextStyle = { ...TYPE.bodyBold, color: P.ink, fontSize: 15 }
const ROW_SUB: import('react-native').TextStyle = { ...TYPE.body, color: P.inkDim, fontSize: 12, marginTop: 2 }

interface GpsState {
  status: 'idle' | 'pending' | 'ok' | 'denied'
  lat?: number
  lng?: number
}

// round/new is a hidden tab, so it stays mounted after the player leaves it:
// the next "Start live round" reopened the last course's setup step or a
// half-filled add-course form (#1075). Remount on every blur instead.
export default function NewRound() {
  const [visit, setVisit] = useState(0)
  useFocusEffect(useCallback(() => () => setVisit((v) => v + 1), []))
  return <NewRoundScreen key={visit} />
}

function NewRoundScreen() {
  const { user } = useAuth()
  const router = useRouter()
  const params = useLocalSearchParams<{ mode?: string; capture?: string }>()
  // Two entry points from the home tab: 'live' (GPS-tracked) and
  // 'past' (post-round entry). Default to 'live' since that's the
  // primary CTA — anyone reaching this page without a mode is most
  // likely about to play.
  const mode: 'live' | 'past' = params.mode === 'past' ? 'past' : 'live'
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [apiResults, setApiResults] = useState<OpenGolfApiSearchResult[]>([])
  const [localResults, setLocalResults] = useState<CourseRow[]>([])
  const [facilityResults, setFacilityResults] = useState<FacilityRow[]>([])
  // Facility-first drill-down: tapping a facility card fetches its units and
  // sets `facility` — the results list swaps to just that facility's units
  // until the query changes or the user taps Back. Mirrors web CourseSearch.
  const [facility, setFacility] = useState<FacilityRow | null>(null)
  const [units, setUnits] = useState<CourseRow[]>([])
  const [facilityError, setFacilityError] = useState(false)
  // Monotonic token so a slow getFacilityUnits response from an earlier
  // facility tap can't overwrite the units of a facility tapped later.
  const facilityReqRef = useRef(0)
  const [searching, setSearching] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showManualForm, setShowManualForm] = useState(false)
  // Once a course is resolved we step to a lightweight setup view (tee pick)
  // before creating the round — mirrors web's NewRoundPage, where tee is an
  // up-front field. Null = still on the course-search screen.
  const [pendingCourse, setPendingCourse] = useState<{
    id: string
    name: string
  } | null>(null)
  const [gps, setGps] = useState<GpsState>({ status: 'idle' })
  const searchAbort = useRef<AbortController | null>(null)
  // Synchronous double-tap guard for round creation. `busy` state updates a
  // tick later, so a fast double-tap on "Start round" could fire startWith
  // twice and create two rounds — a ref blocks the second call immediately.
  // (Mirrors persistShotInFlightRef in useShotActions.) (#639)
  const startInFlightRef = useRef(false)
  const insets = useSafeAreaInsets()

  // Debounce 300ms.
  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(query), 300)
    return () => clearTimeout(id)
  }, [query])

  // A new search always clears facility drill-down — otherwise a fresh
  // query could strand the picker inside a stale facility whose units no
  // longer match what was typed. Mirrors web CourseSearch.
  useEffect(() => {
    // Invalidate any in-flight openFacility so a late response can't re-open
    // a facility the user has navigated away from.
    facilityReqRef.current++
    setFacility(null)
    setUnits([])
    setFacilityError(false)
  }, [query])

  // Capture GPS once (best-effort) so manual / API course creation can
  // locate the course. Past-round entry is historical — the player may be
  // anywhere — so never prompt for location in that mode.
  useEffect(() => {
    if (mode !== 'live') return
    if (gps.status !== 'idle') return
    setGps({ status: 'pending' })
    ;(async () => {
      try {
        // expo-location's permission request can hang on Android if the
        // activity is recreated mid-dialog. Race against a 10s timeout —
        // same mechanism as useHoleState.ts; see #278.
        const perm = await Promise.race([
          Location.requestForegroundPermissionsAsync(),
          new Promise<never>((_, rej) =>
            setTimeout(() => rej(new Error('perm-timeout')), 10_000),
          ),
        ]).catch((e: Error) => {
          // eslint-disable-next-line no-console
          console.warn('[round/new perm-timeout]', e.message)
          return { status: 'undetermined' as const }
        })
        if (perm.status !== 'granted') {
          setGps({ status: 'denied' })
          return
        }
        const loc = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Low,
        })
        setGps({
          status: 'ok',
          lat: loc.coords.latitude,
          lng: loc.coords.longitude,
        })
      } catch {
        setGps({ status: 'denied' })
      }
    })()
  }, [gps.status, mode])

  // Ranking only (#898): where the phone is, when location is already allowed —
  // this never asks. Mapbox's, as the live round uses (expo-location delivered
  // nothing on Android, #704). Not used to place a new course: past-round entry
  // happens anywhere. Like web: a remembered fix only if under 10 min old (an
  // older one can be another state, and ranked its courses first), then one
  // fresh fix, given 10 s.
  const [knownPos, setKnownPos] = useState<{ lat: number; lng: number } | null>(null)
  useEffect(() => {
    let live = true
    const take = (l: { coords: { latitude: number; longitude: number } } | null | undefined) => {
      const { latitude: lat, longitude: lng } = l?.coords ?? {}
      if (live && Number.isFinite(lat) && Number.isFinite(lng)) setKnownPos({ lat: lat!, lng: lng! })
    }
    let since = Infinity
    let fresh = false
    const onFix = (l: Parameters<typeof take>[0] & { timestamp?: number }) => {
      // addListener replays the remembered fix first: wait for one taken since
      // (a fix without a timestamp counts as new).
      if (l?.timestamp != null && l.timestamp < since) return
      fresh = true
      take(l)
      locationManager.removeListener(onFix)
      clearTimeout(giveUp)
    }
    let giveUp: ReturnType<typeof setTimeout> | undefined
    ;(async () => {
      const perm = await Location.getForegroundPermissionsAsync().catch(() => null)
      if (!live || perm?.status !== 'granted') return
      // Listen before asking for the remembered fix: on Android, with none
      // remembered, rnmapbox's getLastLocation never calls back, so awaiting it
      // first never started the GPS request (#1807).
      since = Date.now() - 2_000
      locationManager.addListener(onFix)
      giveUp = setTimeout(() => locationManager.removeListener(onFix), 10_000)
      const last = await locationManager.getLastKnownLocation().catch(() => null)
      if (!fresh && last?.timestamp != null && Date.now() - last.timestamp < 10 * 60_000) take(last)
    })()
    return () => {
      live = false
      clearTimeout(giveUp)
      locationManager.removeListener(onFix)
    }
  }, [])
  const near = gps.status === 'ok' ? { lat: gps.lat!, lng: gps.lng! } : knownPos
  // Allowed but no fix yet: Near you says it's finding them, not 'allow
  // location' (#1807). Live mode's own request counts while it's pending.
  const [locAllowed, setLocAllowed] = useState(false)
  useEffect(() => {
    Location.getForegroundPermissionsAsync()
      .then((p) => setLocAllowed(p.status === 'granted'))
      .catch(() => {})
  }, [])
  const locating = locAllowed || gps.status === 'pending'
  // ~1 km of rounding, so a later or jittering fix doesn't re-run the search.
  const nearKey = near ? `${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : null

  // Run search whenever debounced query changes. Facility-first: local
  // results split into standalone courses (no facility_id) and facility
  // units. Units are never dropped from the result set — a unit's facility
  // is re-anchored in via getFacilitiesByIds so a search for e.g. "Lake
  // Hefner South" still surfaces the "Lake Hefner Golf Club" facility card
  // even when the name match wasn't on the facility row itself. Mirrors
  // web's useCourseSearch exactly.
  useEffect(() => {
    const term = debouncedQuery.trim()
    searchAbort.current?.abort()
    if (!term) {
      setApiResults([])
      setLocalResults([])
      setFacilityResults([])
      setSearching(false)
      return
    }
    const ctrl = new AbortController()
    searchAbort.current = ctrl
    setSearching(true)
    ;(async () => {
      // The outside directory runs alongside our search but never holds our
      // results back: its hits join the list when (if) they arrive.
      const apiCall = searchOpenGolfApi(term, ctrl.signal).catch(
        () => [] as OpenGolfApiSearchResult[],
      )
      const [local, facilitySearch] = await Promise.allSettled([
        searchCourses(supabase, term, 10, ctrl.signal, near).then(({ data, error }) => {
          // Abort propagates here as a PostgrestError shape with code:'' and
          // message starting "AbortError:" — but the cleanest gate is the
          // signal itself, robust to postgrest-js error-shape drift. See
          // #291.
          if (ctrl.signal.aborted) return [] as CourseRow[]
          if (error) {
            // eslint-disable-next-line no-console
            console.warn('[round/new searchCourses]', error.message)
            return [] as CourseRow[]
          }
          return (data ?? []) as unknown as CourseRow[]
        }),
        searchFacilities(supabase, term, 10, ctrl.signal).then(({ data, error }) => {
          if (ctrl.signal.aborted) return [] as FacilityRow[]
          if (error) {
            // eslint-disable-next-line no-console
            console.warn('[round/new searchFacilities]', error.message)
            return [] as FacilityRow[]
          }
          return (data ?? []) as unknown as FacilityRow[]
        }),
      ])
      if (ctrl.signal.aborted) return
      const localRows: CourseRow[] = local.status === 'fulfilled' ? local.value : []
      const byName: FacilityRow[] =
        facilitySearch.status === 'fulfilled' ? facilitySearch.value : []
      const { standalone, facilities } = await resolveFacilityResults(
        localRows,
        byName,
        async (ids) => {
          const r = await getFacilitiesByIds(supabase, ids)
          return (r.data ?? []) as unknown as FacilityRow[]
        },
      )
      if (ctrl.signal.aborted) return
      setApiResults([])
      setLocalResults(standalone)
      setFacilityResults(facilities)
      setSearching(false)
      const apiRaw = await apiCall
      if (ctrl.signal.aborted) return
      const apiDeduped = apiRaw.filter(
        (h) =>
          !localRows.some((c) => isProbableSameCourse(h, c)) &&
          !facilities.some((f) =>
            isProbableSameCourse(h, { name: f.name, state: f.state, city: f.city }),
          ),
      )
      setApiResults(apiDeduped)
    })().finally(() => {
      if (!ctrl.signal.aborted) setSearching(false)
    })
    return () => ctrl.abort()
    // `near` is read through nearKey: only a ~1 km move re-runs the search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQuery, nearKey])

  const gpsCoords = gps.status === 'ok' ? { lat: gps.lat!, lng: gps.lng! } : null
  const hasResults =
    apiResults.length > 0 || localResults.length > 0 || facilityResults.length > 0
  // Courses that may be closed (#1508) list last, under every other result.
  const { open: openResults, mayBeClosed } = splitMayBeClosed(localResults)
  const courseRow = (c: CourseRow, first: boolean) => (
    <CourseResultRow
      key={c.id}
      course={c}
      near={near}
      first={first}
      disabled={busy}
      onPress={() => setPendingCourse({ id: c.id, name: c.name })}
    />
  )
  // Pin "Add it" below the results whenever there's a query to name the
  // course from — not only on an empty search. Near-but-wrong fuzzy
  // matches used to trap the user with no way to add the course they
  // actually meant (#472). Mirrors web CourseSearch.
  const showAddNew = !searching && debouncedQuery.trim().length > 0

  async function openFacility(f: FacilityRow) {
    const reqId = ++facilityReqRef.current
    const { data, error } = await getFacilityUnits(supabase, f.id)
    // A newer facility tap bumped the counter — drop this stale response.
    if (facilityReqRef.current !== reqId) return
    setFacility(f)
    if (error) {
      // Surface fetch failure as an error state instead of an empty facility.
      // eslint-disable-next-line no-console
      console.warn('[round/new getFacilityUnits]', error.message)
      setUnits([])
      setFacilityError(true)
      return
    }
    setFacilityError(false)
    // Units that may be closed (#1508) list last, as in search.
    const { open, mayBeClosed } = splitMayBeClosed((data ?? []) as unknown as CourseRow[])
    setUnits([...open, ...mayBeClosed])
  }

  async function startWith(
    courseId: string,
    tee: { courseTeeId: string | null; teeColor: string | null },
    captureMode: CaptureMode,
    holeCount: number,
    greenStimp: number | null,
    playedAt: string,
  ) {
    if (!user) return
    if (startInFlightRef.current) return
    startInFlightRef.current = true
    setBusy(true)
    setError(null)
    let createdRoundId: string | null = null
    try {
      const { data: existingHoles, error: holesError } = await supabase
        .from('holes')
        .select('id, number, par')
        .eq('course_id', courseId)
        .order('number')
      if (holesError) throw holesError
      // The player's count from the setup step (#727), stored on the round.
      const existing = (existingHoles ?? []).filter((h) => h.number <= holeCount)
      const expectedCount = holeCount
      const { data: round, error: roundError } = await createRound(supabase, {
        user_id: user.id,
        course_id: courseId,
        played_at: playedAt,
        hole_count: holeCount,
        // Past-round entry persists a total_score sentinel (0) at creation
        // so re-opening the round from the home list routes to the editable
        // scorecard, never the live map state machine. Live rounds leave
        // total_score null — that's the in-progress signal. See #514.
        ...(mode === 'past' ? { total_score: 0 } : {}),
        // Tee is optional; only record it when the player picked one in the
        // setup step. A rated tee is the input WHS differentials need (#542).
        ...(tee?.courseTeeId
          ? { course_tee_id: tee.courseTeeId, tee_color: tee.teeColor }
          : {}),
        // Capture mode steers the live flow only; past entry keeps the
        // 'track_patterns' column default.
        ...(mode === 'live' && captureMode ? { capture_mode: captureMode } : {}),
        // Course stimp is optional (#1873): untouched leaves the column null.
        ...(greenStimp != null ? { green_stimp: greenStimp } : {}),
      })
      if (roundError || !round) throw roundError ?? new Error('Round insert failed')
      createdRoundId = round.id

      // Courses range from fully unmapped (most private clubs — zero
      // `holes` rows) to partially mapped (the crawler averages ~14 of 18
      // from OSM). Either way, every hole the round needs an FK target for
      // must have a real `holes` row, or hole_scores can't be created for
      // it and persistShot silently no-ops on the padded holes (#525).
      // Materialize whichever hole numbers are missing.
      const byNumber = new Map<number, { id: string }>()
      for (const h of existing) byNumber.set(h.number, { id: h.id })

      const missing = Array.from(
        { length: expectedCount },
        (_, i) => i + 1,
      ).filter((n) => !byNumber.has(n))
      if (missing.length > 0) {
        // A direct holes insert is blocked by RLS (migration 0026) on any
        // course the user didn't create — which is every crawler/public
        // course. Materialize through the insert_synthetic_hole SECURITY
        // DEFINER RPC instead (it authorizes by round ownership), the same
        // path the web uses via ensureRealHole. The RPC is idempotent
        // (ON CONFLICT (course_id, number) DO NOTHING → re-select), so a
        // partial failure + retry self-heals. Par defaults to 4; later
        // enrichment / shot logging upgrades the row in place.
        const created = await Promise.all(
          missing.map((n) =>
            supabase.rpc('insert_synthetic_hole', {
              p_course_id: courseId,
              p_number: n,
              p_par: 4,
              p_round_id: round.id,
            }),
          ),
        )
        const failed = created.find((r) => r.error)
        if (failed?.error) throw failed.error
        created.forEach((r, i) => {
          byNumber.set(missing[i]!, { id: r.data as string })
        })
      }

      // Single batch insert beats per-hole round-trips; round was just
      // created so there's nothing to conflict against.
      const holeScoreRows = Array.from(byNumber.values()).map((h) => ({
        round_id: round.id,
        hole_id: h.id,
        score: 0,
      }))
      if (holeScoreRows.length > 0) {
        const { error: hsError } = await supabase
          .from('hole_scores')
          .insert(holeScoreRows)
        if (hsError) throw hsError
      }

      // Setup fully succeeded — clear so the catch below won't roll it back.
      createdRoundId = null
      router.replace({
        pathname: '/(app)/round/[id]',
        params: { id: round.id, hole: '1', mode },
      })
    } catch (err) {
      // Roll back a partially-created round so a failed hole / hole_scores
      // setup doesn't leave a stray blank round in the list. (#639)
      if (createdRoundId) {
        // best-effort rollback — ignore any delete failure
        try {
          await deleteRound(supabase, createdRoundId, user.id)
        } catch {
          /* noop */
        }
      }
      setError((err as Error).message)
    } finally {
      setBusy(false)
      startInFlightRef.current = false
    }
  }

  async function startWithApiCourse(r: OpenGolfApiSearchResult) {
    setBusy(true)
    setError(null)
    try {
      const { data: existing } = await getCourseByExternalId(supabase, r.id)
      if (existing) {
        setPendingCourse({ id: existing.id, name: existing.name })
        setBusy(false)
        return
      }
      const detail = await getOpenGolfApiCourse(r.id)
      const city = detail.city ?? r.city ?? null
      const state = detail.state ?? r.state ?? null
      const candidateName = detail.name || r.name
      const { data: localMatches } = await searchCourses(supabase, candidateName, 5)
      const dupe = (localMatches ?? []).find((c) =>
        isProbableSameCourse(
          { name: candidateName, state, city },
          { name: c.name, state: c.state, city: c.city },
        ),
      )
      if (dupe) {
        setPendingCourse({ id: dupe.id, name: dupe.name })
        setBusy(false)
        return
      }
      // `created_by` required by holes INSERT policy (migration 0026):
      // the followup createHoles call below RLS-fails on courses with
      // created_by IS NULL.
      if (!user) throw new Error('not authenticated')
      // GPS is only captured in live mode, where the player is at the course:
      // it locates the COURSE, never a tee — they may be anywhere on it (#1061).
      const { data: course, error: courseErr } = await createCourse(supabase, {
        name: detail.name || r.name,
        city,
        state,
        lat: gpsCoords?.lat ?? null,
        lng: gpsCoords?.lng ?? null,
        external_id: r.id,
        created_by: user.id,
      })
      if (courseErr || !course) throw courseErr ?? new Error('Course insert failed')

      const holes: HoleInsert[] =
        detail.holes.length > 0
          ? detail.holes.map((h) => ({
              course_id: course.id,
              number: h.number,
              par: h.par,
              yards: h.yards ?? null,
              stroke_index: null,
            }))
          : new Array(18).fill(null).map((_, idx) => ({
              course_id: course.id,
              number: idx + 1,
              par: 4,
              stroke_index: null,
            }))
      const { error: holeErr } = await createHoles(supabase, holes)
      if (holeErr) throw holeErr
      if (detail.tees.length > 0) {
        await upsertCourseTees(
          supabase,
          detail.tees.map((t) => ({
            course_id: course.id,
            tee_color: t.color,
            tee_name: t.name ?? null,
            course_rating: t.rating ?? null,
            slope_rating: t.slope ?? null,
            total_yards: t.totalYards ?? null,
            par: t.par ?? null,
          })),
        )
      }
      setPendingCourse({ id: course.id, name: detail.name || r.name })
      setBusy(false)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  if (showManualForm) {
    return (
      <ManualCourseForm
        initialName={query}
        gpsCoords={gpsCoords}
        busy={busy}
        onCancel={() => setShowManualForm(false)}
        onCreate={async ({ name, city, state, country, pars }) => {
          setBusy(true)
          setError(null)
          try {
            if (!user) throw new Error('not authenticated')
            const { data: course, error: courseErr } = await createCourse(supabase, {
              name: name.trim(),
              city: city.trim() || null,
              state: state.trim() || null,
              country: country.trim() || null,
              lat: gpsCoords?.lat ?? null,
              lng: gpsCoords?.lng ?? null,
              created_by: user.id,
            })
            if (courseErr || !course) {
              throw courseErr ?? new Error('Course insert failed')
            }
            const holes: HoleInsert[] = pars.map((par, idx) => ({
              course_id: course.id,
              number: idx + 1,
              par,
              stroke_index: null,
            }))
            const { error: holeErr } = await createHoles(supabase, holes)
            if (holeErr) throw holeErr
            setShowManualForm(false)
            setPendingCourse({ id: course.id, name: name.trim() })
            setBusy(false)
          } catch (err) {
            setError((err as Error).message)
            setBusy(false)
          }
        }}
      />
    )
  }

  if (pendingCourse) {
    return (
      <RoundSetupStep
        courseId={pendingCourse.id}
        courseName={pendingCourse.name}
        mode={mode}
        initialCapture={params.capture === 'track_patterns' ? 'track_patterns' : undefined}
        busy={busy}
        onBack={() => setPendingCourse(null)}
        onStart={(courseTeeId, teeColor, captureMode, holeCount, greenStimp, playedAt) =>
          startWith(pendingCourse.id, { courseTeeId, teeColor }, captureMode, holeCount, greenStimp, playedAt)
        }
      />
    )
  }

  return (
    <PaperSurface style={{ flex: 1, paddingTop: insets.top + 14, paddingHorizontal: 18, paddingBottom: 18 }}>
      <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...META, marginBottom: 6 }}>
        {mode === 'past' ? 'Log past round' : 'Start live round'}
      </Text>
      <Text
        maxFontSizeMultiplier={FONT_CAP}
        style={[TYPE.serif, {
          color: P.ink,
          fontSize: 28,
          marginBottom: 14,
        }]}
      >
        {mode === 'past' ? 'Pick the course you played' : 'Pick a course to start'}
      </Text>
      <TextInput
        placeholder="Search courses…"
        placeholderTextColor="#8A8B7E"
        value={query}
        onChangeText={setQuery}
        autoCapitalize="words"
        style={[TYPE.body, {
          // Explicit ink color — without it Android falls back to the system
          // theme's text color, which is invisible on the cream input in dark
          // mode. Matches the manual-course inputs (inputStyle).
          color: P.ink,
          backgroundColor: P.raised,
          borderWidth: 1,
          borderColor: P.ink,
          borderRadius: R,
          paddingHorizontal: 12,
          paddingVertical: 12,
          fontSize: 15,
          marginBottom: 14,
        }]}
      />

      {searching && (
        <ActivityIndicator color={P.forest} style={{ marginVertical: 8 }} />
      )}

      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {!facility && query.trim() === '' && (
          <NearYou near={near} locating={locating} disabled={busy} live={mode === 'live'} onPick={(c) => setPendingCourse({ id: c.id, name: c.name })} />
        )}
        {facility ? (
          <View style={{ marginBottom: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <PressableTouch
                onPress={() => {
                  facilityReqRef.current++
                  setFacility(null)
                  setUnits([])
                  setFacilityError(false)
                }}
              >
                <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.bodyBold, { color: P.forest, fontSize: 13 }]}>‹ Back</Text>
              </PressableTouch>
              <Text maxFontSizeMultiplier={FONT_CAP} style={META}>{facility.name}</Text>
            </View>
            {units.map((unit, i) => (
              <PressableTouch
                key={unit.id}
                onPress={() =>
                  setPendingCourse({
                    id: unit.id,
                    name: `${facility.name} — ${unit.unit_name ?? unit.name}`,
                  })
                }
                disabled={busy}
                style={{
                  borderTopWidth: i === 0 ? 0 : 1,
                  borderColor: P.line,
                  paddingVertical: 14,
                  opacity: busy ? 0.4 : 1,
                }}
              >
                <Text maxFontSizeMultiplier={FONT_CAP} style={ROW_TITLE}>
                  {unit.unit_name ?? unit.name}
                </Text>
                {unit.closed_reason ? (
                  <Text maxFontSizeMultiplier={FONT_CAP} style={[ROW_SUB, { color: P.warn }]}>
                    {MAY_BE_CLOSED}
                  </Text>
                ) : null}
              </PressableTouch>
            ))}
            {units.length === 0 && (
              <Text
                maxFontSizeMultiplier={FONT_CAP}
                style={[TYPE.body, {
                  color: facilityError ? P.neg : P.inkDim,
                  fontSize: 13,
                  paddingVertical: 14,
                }]}
              >
                {facilityError
                  ? "Couldn't load courses — go back and try again."
                  : 'No courses listed.'}
              </Text>
            )}
          </View>
        ) : (
          <>
            {facilityResults.length > 0 && (
              <View style={{ marginBottom: 14 }}>
                <SectionHead title="Facilities" />
                {facilityResults.map((f, i) => (
                  <PressableTouch
                    key={f.id}
                    onPress={() => openFacility(f)}
                    disabled={busy}
                    style={{
                      borderTopWidth: i === 0 ? 0 : 1,
                      borderColor: P.line,
                      paddingVertical: 14,
                      opacity: busy ? 0.4 : 1,
                    }}
                  >
                    <Text maxFontSizeMultiplier={FONT_CAP} style={ROW_TITLE}>
                      {f.name}
                    </Text>
                    {(() => {
                      const where = [f.city, f.state].filter((s) => !!s).join(', ')
                      return where ? (
                        <Text maxFontSizeMultiplier={FONT_CAP} style={ROW_SUB}>
                          {where}
                        </Text>
                      ) : null
                    })()}
                  </PressableTouch>
                ))}
              </View>
            )}

            {(localResults.length > 0 || apiResults.length > 0) && (
              <View style={{ marginBottom: 14 }}>
                <SectionHead title="Courses" />
                {openResults.map((c, i) => courseRow(c, i === 0))}
                {apiResults.map((r, i) => (
                  <Pressable
                    key={r.id}
                    onPress={() => startWithApiCourse(r)}
                    disabled={busy}
                    style={{
                      borderTopWidth: i === 0 && openResults.length === 0 ? 0 : 1,
                      borderColor: P.line,
                      paddingVertical: 14,
                      opacity: busy ? 0.4 : 1,
                    }}
                  >
                    <Text maxFontSizeMultiplier={FONT_CAP} style={ROW_TITLE}>
                      {r.name}
                    </Text>
                    {formatLocation(r) ? (
                      <Text maxFontSizeMultiplier={FONT_CAP} style={ROW_SUB}>
                        {formatLocation(r)}
                      </Text>
                    ) : null}
                  </Pressable>
                ))}
                {mayBeClosed.map((c, i) =>
                  courseRow(c, i === 0 && openResults.length === 0 && apiResults.length === 0),
                )}
              </View>
            )}
          </>
        )}

        {!facility && showAddNew && (
          <Key
            accessibilityLabel={hasResults ? "Don't see your course? Add it →" : 'Course not found? Add it →'}
            onPress={() => setShowManualForm(true)}
            style={{ marginTop: hasResults ? 8 : 0 }}
            faceStyle={{ minHeight: 48 }}
          >
            <KeyText bold>
              {hasResults ? "Don't see your course? Add it →" : 'Course not found? Add it →'}
            </KeyText>
          </Key>
        )}

        {error && (
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.neg, fontSize: 13, marginTop: 12 }]}>
            {error}
          </Text>
        )}

        <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...META, fontSize: 11, marginTop: 28 }}>
          Course data from OpenGolfAPI, GolfCourseAPI, and ©{' '}
          {/* OSM's ODbL attribution guidelines ask for a link to the copyright
              page where possible — RN can, via Linking. */}
          <Text
            onPress={() =>
              Linking.openURL('https://www.openstreetmap.org/copyright')
            }
            style={{ textDecorationLine: 'underline' }}
          >
            OpenStreetMap
          </Text>{' '}
          contributors (ODbL)
        </Text>
      </ScrollView>
    </PaperSurface>
  )
}

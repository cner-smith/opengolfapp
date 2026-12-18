import { useEffect, useMemo, useRef, useState } from 'react'
import {
  courseDistanceYards,
  courseResultLine,
  formatLocation,
  MAY_BE_CLOSED,
  nearestCourses,
  splitMayBeClosed,
} from '@oga/core'
import { coursesAround, getFacilityUnits } from '@oga/supabase'
import type { Database } from '@oga/supabase'
import {
  useCourseSearch,
  useCreateManualCourse,
  useImportApiCourse,
} from '../../hooks/useCourses'
import { toUserMessage } from '../../lib/errors'
import { supabase } from '../../lib/supabase'
import { useUnits } from '../../hooks/useUnits'

type FacilityRow = Database['public']['Tables']['facilities']['Row']
type CourseRow = Database['public']['Tables']['courses']['Row']

interface CourseSearchProps {
  selectedCourseId: string | null
  onSelect: (courseId: string, courseName: string) => void
  /** Capture GPS once to locate a newly added course (#1061).
   *  Only meaningful for live rounds, where the player is at the course; defaults to false so past-round
   *  entry doesn't trigger a permission prompt. */
  requestGps?: boolean
  /** Pre-seeds the search box, e.g. with an imported payload's course_name
   *  hint, so the user lands on likely matches immediately instead of an
   *  empty field. Only used as the initial value — later prop changes
   *  don't reset an in-progress search. */
  initialQuery?: string
  /** New round only: the empty box offers the courses near the player (#1665). */
  showNearby?: boolean
}

interface GpsState {
  status: 'idle' | 'pending' | 'ok' | 'denied'
  lat?: number
  lng?: number
}

export function CourseSearch({
  selectedCourseId,
  onSelect,
  requestGps = false,
  initialQuery = '',
  showNearby = false,
}: CourseSearchProps) {
  const [query, setQuery] = useState(initialQuery)
  const [creatingManual, setCreatingManual] = useState(false)
  const [gps, setGps] = useState<GpsState>({ status: 'idle' })
  const [facility, setFacility] = useState<FacilityRow | null>(null)
  const [units, setUnits] = useState<CourseRow[]>([])
  const [facilityError, setFacilityError] = useState(false)
  // Monotonic token so a slow getFacilityUnits response from an earlier
  // facility tap can't overwrite the units of a facility tapped later.
  const facilityReqRef = useRef(0)
  // Ranking only (#898): where the player is, when the browser already allows
  // it — search never asks. Not used to place a new course: past-round entry
  // happens anywhere.
  const [knownPos, setKnownPos] = useState<{ lat: number; lng: number } | null>(null)
  const [knownAllowed, setKnownAllowed] = useState(false)
  useEffect(() => {
    if (requestGps || typeof navigator === 'undefined' || !navigator.permissions) return
    let live = true
    navigator.permissions
      .query({ name: 'geolocation' })
      .then((s) => {
        if (s.state !== 'granted') return
        if (live) setKnownAllowed(true)
        navigator.geolocation.getCurrentPosition(
          (pos) => live && setKnownPos({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
          () => {},
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 600_000 },
        )
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [requestGps])
  const near = gps.status === 'ok' ? { lat: gps.lat!, lng: gps.lng! } : knownPos
  // Allowed but no fix yet: Near you says it's finding them, not 'allow
  // location' (#1807).
  const locating = knownAllowed || gps.status === 'pending'
  const search = useCourseSearch(query, near)
  const importApi = useImportApiCourse()

  const apiResults = search.data?.api ?? []
  const localResults = search.data?.standalone ?? []
  // Courses that may be closed (#1508) list last, under every other result.
  const { open: openResults, mayBeClosed } = splitMayBeClosed(localResults)
  const { unit } = useUnits()
  const courseRow = (c: (typeof localResults)[number]) => {
    // Always a second line, so same-named courses differ (#1656).
    const line = courseResultLine(c, near, unit)
    return (
    <SearchRow
      key={c.id}
      selected={selectedCourseId === c.id}
      title={c.name}
      distance={line.distance ?? undefined}
      subtitle={line.detail}
      note={c.closed_reason ? MAY_BE_CLOSED : undefined}
      onClick={() => {
        onSelect(c.id, c.name)
        setQuery('')
      }}
    />
    )
  }
  const facilityResults = search.data?.facilities ?? []
  const hasResults =
    apiResults.length > 0 || localResults.length > 0 || facilityResults.length > 0
  // The "Add it" affordance is pinned to the bottom of the results
  // whenever there's a query to name the course from — not only when the
  // search came back empty. Fuzzy/near-but-wrong matches used to trap the
  // user with no way to add the course they actually meant (#472).
  const showAddNew = !search.isLoading && query.trim().length > 0

  // A new search or a closed dropdown always clears facility drill-down —
  // otherwise a fresh query could strand the picker inside a stale facility
  // whose units no longer match what was typed.
  useEffect(() => {
    // Invalidate any in-flight openFacility so a late response can't re-open
    // a facility the user has navigated away from.
    facilityReqRef.current++
    setFacility(null)
    setUnits([])
    setFacilityError(false)
  }, [query])

  async function openFacility(f: FacilityRow) {
    const reqId = ++facilityReqRef.current
    const { data, error } = await getFacilityUnits(supabase, f.id)
    // A newer facility tap bumped the counter — drop this stale response.
    if (facilityReqRef.current !== reqId) return
    setFacility(f)
    if (error) {
      console.warn('[CourseSearch getFacilityUnits]', error.message)
      setUnits([])
      setFacilityError(true)
      return
    }
    setFacilityError(false)
    // Units that may be closed (#1508) list last, as in search.
    const { open, mayBeClosed } = splitMayBeClosed((data ?? []) as unknown as CourseRow[])
    setUnits([...open, ...mayBeClosed])
  }

  // Capture GPS once when the parent has opted in (live-round mode) so
  // manual + API imports can locate the course.
  // Past-round entry skips this — no need to prompt for location.
  useEffect(() => {
    if (!requestGps) return
    if (gps.status !== 'idle') return
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGps({ status: 'denied' })
      return
    }
    setGps({ status: 'pending' })
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        setGps({
          status: 'ok',
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        }),
      () => setGps({ status: 'denied' }),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60_000 },
    )
  }, [requestGps, gps.status])

  const gpsCoords = gps.status === 'ok' ? { lat: gps.lat!, lng: gps.lng! } : null

  async function handleSelectApi(id: string, name: string, location: string) {
    const course = await importApi.mutateAsync({
      apiId: id,
      fallbackName: name,
      fallbackLocation: location,
      gpsCoords,
    })
    onSelect(course.id, course.name)
    setQuery('')
  }

  return (
    <div className="flex flex-col" style={{ gap: 10 }}>
      <input
        type="text"
        placeholder="Search courses…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="w-full bg-caddie-surface text-caddie-ink"
        style={{
          border: '1px solid #D9D2BF',
          borderRadius: 2,
          padding: '10px 12px',
          fontSize: 14,
        }}
      />

      {showNearby && query.trim().length === 0 && !creatingManual && (
        <NearYou
          near={near}
          locating={locating}
          // Asking for GPS = a live round: only then is the nearest course the one being played.
          playHereKey={requestGps}
          onPick={(c) => onSelect(c.id, c.name)}
          row={(c, i) => {
            const line = courseResultLine(c, near, unit)
            return (
              <SearchRow
                key={c.id}
                className="nf-rise"
                style={i === 0 ? { animationDelay: '0ms', borderTop: 'none' } : { animationDelay: `${i * 80}ms` }}
                selected={selectedCourseId === c.id}
                title={c.name}
                distance={line.distance ?? undefined}
                subtitle={line.detail}
                onClick={() => onSelect(c.id, c.name)}
              />
            )
          }}
        />
      )}

      {query.trim().length > 0 && !creatingManual && (
        <div
          className="bg-caddie-surface"
          style={{
            border: '1px solid #D9D2BF',
            borderRadius: 2,
            maxHeight: 280,
            overflowY: 'auto',
          }}
        >
          {search.isLoading && !facility && (
            <div
              className="text-caddie-ink-mute"
              style={{ padding: 14, fontSize: 13 }}
            >
              Searching…
            </div>
          )}

          {facility ? (
            <SearchGroup
              label={facility.name}
              onBack={() => {
                facilityReqRef.current++
                setFacility(null)
                setUnits([])
                setFacilityError(false)
              }}
            >
              {units.map((unit) => (
                <SearchRow
                  key={unit.id}
                  selected={selectedCourseId === unit.id}
                  title={unit.unit_name ?? unit.name}
                  note={unit.closed_reason ? MAY_BE_CLOSED : undefined}
                  onClick={() => {
                    onSelect(unit.id, `${facility.name} — ${unit.unit_name ?? unit.name}`)
                    setQuery('')
                  }}
                />
              ))}
              {units.length === 0 && (
                <div
                  className="text-caddie-ink-mute"
                  style={{ padding: 14, fontSize: 13 }}
                >
                  {facilityError
                    ? "Couldn't load courses — go back and try again."
                    : 'No courses listed.'}
                </div>
              )}
            </SearchGroup>
          ) : (
            <>
              {!search.isLoading && facilityResults.length > 0 && (
                <SearchGroup label="Facilities">
                  {facilityResults.map((f) => (
                    <SearchRow
                      key={f.id}
                      selected={false}
                      title={f.name}
                      subtitle={
                        [f.city, f.state].filter((s) => !!s).join(', ') || undefined
                      }
                      onClick={() => openFacility(f)}
                    />
                  ))}
                </SearchGroup>
              )}

              {!search.isLoading &&
                (localResults.length > 0 || apiResults.length > 0) && (
                  <SearchGroup label="Courses">
                    {openResults.map(courseRow)}
                    {apiResults.map((r) => (
                      <SearchRow
                        key={r.id}
                        selected={false}
                        title={r.name}
                        subtitle={formatLocation(r) || undefined}
                        busy={importApi.isPending}
                        onClick={() =>
                          handleSelectApi(r.id, r.name, formatLocation(r))
                        }
                      />
                    ))}
                    {mayBeClosed.map(courseRow)}
                  </SearchGroup>
                )}
            </>
          )}

          {!facility && showAddNew && (
            <button
              type="button"
              onClick={() => setCreatingManual(true)}
              className="block w-full text-left text-caddie-accent transition-colors hover:bg-caddie-bg"
              style={{
                padding: '14px 14px',
                fontSize: 14,
                fontWeight: 500,
                borderTop: hasResults ? '1px solid #D9D2BF' : undefined,
              }}
            >
              {hasResults ? "Don't see your course?" : 'Course not found?'}{' '}
              <span className="font-serif" style={{ fontStyle: 'italic' }}>
                Add it →
              </span>
            </button>
          )}

          {search.error && (
            <div
              className="text-caddie-neg"
              style={{ padding: 14, fontSize: 12 }}
            >
              {toUserMessage(search.error)}
            </div>
          )}
        </div>
      )}

      {importApi.error && (
        <div className="text-caddie-neg" style={{ fontSize: 12 }}>
          {toUserMessage(importApi.error)}
        </div>
      )}

      {creatingManual && (
        <ManualCourseForm
          initialName={query}
          gpsCoords={gpsCoords}
          onCancel={() => setCreatingManual(false)}
          onCreated={(course) => {
            onSelect(course.id, course.name)
            setCreatingManual(false)
            setQuery('')
          }}
        />
      )}
    </div>
  )
}

function SearchGroup({
  label,
  onBack,
  children,
}: {
  label: string
  onBack?: () => void
  children: React.ReactNode
}) {
  return (
    <div>
      <div
        className="text-caddie-ink-dim"
        style={{
          fontSize: 12,
          padding: '10px 14px 6px',
          borderBottom: '1px solid #D9D2BF',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
        }}
      >
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="text-caddie-accent"
            style={{ background: 'transparent', border: 'none', padding: 0, fontSize: 12 }}
          >
            ‹ Back
          </button>
        )}
        <span>{label}</span>
      </div>
      {children}
    </div>
  )
}

// The empty search box (#1665): up to 3 courses near the player, the closest
// under a mile with 'Play here →' (a live round only: a past round is logged
// from anywhere). Without a position, one line saying how,
// or, with location allowed, that the first fix is on its way (#1807).
const PLAY_HERE_YARDS = 1760
function NearYou({
  near,
  locating,
  onPick,
  row,
  playHereKey,
}: {
  near: { lat: number; lng: number } | null
  locating: boolean
  playHereKey: boolean
  onPick: (c: CourseRow) => void
  row: (c: CourseRow, i: number) => React.ReactNode
}) {
  const [rows, setRows] = useState<CourseRow[]>([])
  const [noFix, setNoFix] = useState(false)
  const hasPos = near != null
  useEffect(() => {
    setNoFix(false)
    if (!locating || hasPos) return
    const t = setTimeout(() => setNoFix(true), 15_000)
    return () => clearTimeout(t)
  }, [locating, hasPos])
  const nearKey = near ? `${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : null
  const [failed, setFailed] = useState<unknown>(null)
  useEffect(() => {
    setRows([])
    setFailed(null)
    if (!near) return
    const ctrl = new AbortController()
    coursesAround(supabase, near, ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) setRows(nearestCourses(data as unknown as CourseRow[], near, 3))
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setFailed(e)
      })
    return () => ctrl.abort()
    // `near` is read through nearKey: only a ~1 km move refetches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nearKey])
  if (!near) {
    return (
      <p className="text-caddie-ink-dim" style={{ fontSize: 13 }}>
        {!locating
          ? 'Type a course name, or allow location to see courses near you.'
          : noFix
            ? 'No location fix yet. Type a course name instead.'
            : 'Finding courses near you…'}
      </p>
    )
  }
  if (failed) {
    return (
      <p className="text-caddie-ink-dim" style={{ fontSize: 13 }}>
        Couldn’t load courses near you: {toUserMessage(failed)}
      </p>
    )
  }
  if (rows.length === 0) return null
  const closest = rows[0]!
  const playHere = playHereKey && (courseDistanceYards(closest, near) ?? Infinity) < PLAY_HERE_YARDS
  return (
    <div>
      <h2 className="font-serif text-caddie-ink" style={{ fontSize: 22, fontWeight: 500, marginBottom: 6 }}>
        Near you
      </h2>
      <div className="bg-caddie-surface" style={{ border: '1px solid #D9D2BF', borderRadius: 2 }}>
        {rows.map((c, i) => row(c, i))}
      </div>
      {playHere && (
        <button type="button" className="key key-primary w-full" style={{ marginTop: 10 }} onClick={() => onPick(closest)}>
          Play here <span className="serif-italic">→</span>
        </button>
      )}
    </div>
  )
}

function SearchRow({
  title,
  distance,
  subtitle,
  note,
  selected,
  busy,
  onClick,
  className = '',
  style,
}: {
  title: string
  /** Distance from the player, set in the serif numerals (#1656). */
  distance?: string
  className?: string
  style?: React.CSSProperties
  subtitle?: string
  /** A caution line under the subtitle (#1508). */
  note?: string
  selected: boolean
  busy?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className={`block w-full text-left transition-colors duration-[120ms] hover:bg-caddie-bg active:bg-caddie-surface-2 disabled:opacity-50 ${className}`}
      style={{
        padding: '12px 14px',
        backgroundColor: selected ? 'rgba(31,61,44,0.08)' : undefined,
        borderTop: '1px solid #D9D2BF',
        ...style,
      }}
    >
      <div
        className="font-serif text-caddie-ink"
        style={{ fontSize: 15, fontWeight: 500 }}
      >
        {title}
      </div>
      {subtitle && (
        <div
          className="text-caddie-ink-mute"
          style={{ fontSize: 12, marginTop: 2 }}
        >
          {distance && (
            <span className="font-serif text-caddie-ink" style={{ fontSize: 13 }}>
              {distance} ·{' '}
            </span>
          )}
          {subtitle}
        </div>
      )}
      {note && (
        <div className="text-caddie-warn" style={{ fontSize: 12, marginTop: 2 }}>
          {note}
        </div>
      )}
    </button>
  )
}

const INPUT_STYLE = {
  border: '1px solid #D9D2BF',
  borderRadius: 2,
  padding: '10px 12px',
  fontSize: 14,
} as const

interface ManualCourseFormProps {
  initialName: string
  gpsCoords: { lat: number; lng: number } | null
  onCancel: () => void
  onCreated: (course: { id: string; name: string }) => void
}

function ManualCourseForm({
  initialName,
  gpsCoords,
  onCancel,
  onCreated,
}: ManualCourseFormProps) {
  const create = useCreateManualCourse()
  const [name, setName] = useState(initialName)
  const [city, setCity] = useState('')
  const [state, setState] = useState('')
  const [country, setCountry] = useState('')
  const [holeCount, setHoleCount] = useState<9 | 18>(18)
  const [pars, setPars] = useState<number[]>(() =>
    new Array(18).fill(4) as number[],
  )

  const visiblePars = useMemo(() => pars.slice(0, holeCount), [pars, holeCount])

  function cyclePar(idx: number) {
    setPars((prev) => {
      const next = prev.slice()
      const cur = next[idx] ?? 4
      next[idx] = cur === 3 ? 4 : cur === 4 ? 5 : 3
      return next
    })
  }

  async function submit() {
    if (!name.trim()) return
    const course = await create.mutateAsync({
      name,
      city,
      state,
      country,
      pars: visiblePars,
      gpsCoords,
    })
    onCreated({ id: course.id, name: course.name })
  }

  return (
    <div
      className="bg-caddie-surface"
      style={{
        border: '1px solid #D9D2BF',
        borderRadius: 2,
        padding: 18,
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }}
    >
      <div className="text-caddie-ink" style={{ fontSize: 15, fontWeight: 500 }}>Add a course</div>
      <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: 10 }}>
        <input
          type="text"
          placeholder="Course name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="bg-caddie-bg text-caddie-ink"
          style={INPUT_STYLE}
        />
        <input
          type="text"
          placeholder="City (optional)"
          value={city}
          onChange={(e) => setCity(e.target.value)}
          className="bg-caddie-bg text-caddie-ink"
          style={INPUT_STYLE}
        />
        <input
          type="text"
          placeholder="State / region (optional)"
          value={state}
          onChange={(e) => setState(e.target.value)}
          className="bg-caddie-bg text-caddie-ink"
          style={INPUT_STYLE}
        />
        <input
          type="text"
          placeholder="Country (optional)"
          value={country}
          onChange={(e) => setCountry(e.target.value)}
          className="bg-caddie-bg text-caddie-ink"
          style={INPUT_STYLE}
        />
      </div>

      <div className="flex" style={{ gap: 8 }}>
        <HoleCountChip
          label="18 holes"
          active={holeCount === 18}
          onClick={() => setHoleCount(18)}
        />
        <HoleCountChip
          label="9 holes"
          active={holeCount === 9}
          onClick={() => setHoleCount(9)}
        />
      </div>

      <div>
        <div className="text-caddie-ink-dim" style={{ fontSize: 12, marginBottom: 10 }}>
          Par per hole: tap to cycle 3, 4, 5
        </div>
        {/* 9 circles don't fit a phone-width card; 6 per row there (#1067). */}
        <div className="grid grid-cols-6 sm:grid-cols-9" style={{ gap: 8 }}>
          {visiblePars.map((p, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => cyclePar(idx)}
              className="text-caddie-ink"
              style={{
                background: 'transparent',
                border: 'none',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 4,
              }}
            >
              <span
                className="tabular text-caddie-ink-dim"
                style={{ fontSize: 11 }}
              >
                {idx + 1}
              </span>
              <span
                className="font-serif tabular"
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 999,
                  background: '#EBE5D6',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 15,
                  fontWeight: 500,
                  color: '#1C211C',
                }}
              >
                {p}
              </span>
            </button>
          ))}
        </div>
      </div>

      {gpsCoords && (
        <div className="text-caddie-ink-mute" style={{ fontSize: 12 }}>
          Your current location is saved as the course location.
        </div>
      )}

      {create.error && (
        <div className="text-caddie-neg" style={{ fontSize: 12 }}>
          {toUserMessage(create.error)}
        </div>
      )}

      <div className="flex" style={{ gap: 10, justifyContent: 'flex-end' }}>
        <button
          type="button"
          onClick={onCancel}
          className="text-caddie-ink-dim"
          style={{
            background: 'transparent',
            border: '1px solid #D9D2BF',
            borderRadius: 2,
            padding: '10px 14px',
            fontSize: 13,
          }}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={create.isPending || !name.trim()}
          className="key key-primary"
          style={{
            fontSize: 14,
            fontWeight: 600,
            letterSpacing: '0.02em',
          }}
        >
          {create.isPending ? 'Creating…' : 'Create course'}{' '}
          {!create.isPending && (
            <span className="font-serif" style={{ fontStyle: 'italic' }}>
              →
            </span>
          )}
        </button>
      </div>
    </div>
  )
}

function HoleCountChip({
  label,
  active,
  onClick,
}: {
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        backgroundColor: active ? '#1F3D2C' : '#EBE5D6',
        color: active ? '#F2EEE5' : '#1C211C',
        border: 'none',
        borderRadius: 2,
        padding: '8px 14px',
        fontSize: 12,
        fontWeight: active ? 600 : 400,
      }}
    >
      {label}
    </button>
  )
}

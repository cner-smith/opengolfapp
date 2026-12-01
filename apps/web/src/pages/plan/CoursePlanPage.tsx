import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { groupPlayedCourses, MAY_BE_CLOSED, planIntroLine, rankPlanCourses, shortPlayedDate, splitMayBeClosed } from '@oga/core'
import { getHoleCoordsForCourses, getRoundCourseIds } from '@oga/supabase'
import { useAuth } from '../../hooks/useAuth'
import { useCourseSearch, useHolesForCourse } from '../../hooks/useCourses'
import { useRounds } from '../../hooks/useRounds'
import { useClubDispersion } from '../rounds/hooks/useClubDispersion'
import { supabase } from '../../lib/supabase'

// The newest played courses listed under an empty search box. Ten keeps the
// mapped-count read (~18 holes each) under PostgREST's 1000-row cap.
const PLAYED_ROWS = 10

function mappedLabel(counts: { holeCount: number; mappedCount: number } | null): string | null {
  if (counts == null) return null
  if (counts.mappedCount === 0) return 'Not mapped yet'
  return counts.mappedCount === counts.holeCount
    ? `${counts.holeCount} holes mapped`
    : `${counts.mappedCount} of ${counts.holeCount} holes mapped`
}

// Course Planner landing page — search an already-imported course, then
// navigate to the hole-by-hole planner. Read-only: no round/shot writes.
// Only `local` (already-imported) search hits are shown — planning needs
// a real `courses` row (id) to route on; OpenGolfAPI hits aren't rows yet
// and importing one is a separate, heavier flow (see CourseSearch.tsx).
//
// Course names repeat (seven "Bear Creek Golf Club"s, #1223), so each row says
// how much of the course is mapped, and courses the player has played lead.
export default function CoursePlanPage() {
  const [query, setQuery] = useState('')
  const { user } = useAuth()
  // Ranking only (#898), as in CourseSearch: where the player is, when the
  // browser already allows it. Search never asks.
  const [near, setNear] = useState<{ lat: number; lng: number } | null>(null)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.permissions) return
    let live = true
    navigator.permissions
      .query({ name: 'geolocation' })
      .then((s) => {
        if (s.state !== 'granted') return
        navigator.geolocation.getCurrentPosition(
          (pos) => live && setNear({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
          () => {},
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 600_000 },
        )
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])
  const { data, isLoading } = useCourseSearch(query, near)
  const navigate = useNavigate()

  const courses = data?.local ?? []
  const ids = courses.map((c) => c.id)
  const detail = useQuery({
    queryKey: ['plan-courses', ids, user?.id],
    enabled: ids.length > 0 && !!user,
    queryFn: async () => {
      const [holes, rounds] = await Promise.all([
        getHoleCoordsForCourses(supabase, ids),
        getRoundCourseIds(supabase, user!.id, ids),
      ])
      if (holes.error) throw holes.error
      if (rounds.error) throw rounds.error
      return { holes: holes.data ?? [], played: rounds.data }
    },
  })
  useEffect(() => {
    if (detail.error) console.error('[CoursePlanPage/detail] counts failed; showing the unranked list', detail.error)
  }, [detail.error])
  // Until the counts land (or if they fail) the rows keep the search's order
  // and say nothing about mapping.
  const ranked = detail.data
    ? rankPlanCourses(courses, detail.data.holes, detail.data.played)
    : courses.map((c) => ({ ...c, counts: null }))
  // Courses that may be closed (#1508) list last, as in the round's course search.
  const split = splitMayBeClosed<(typeof ranked)[number]>(ranked)
  const rows = [...split.open, ...split.mayBeClosed]
  const hasQuery = query.trim().length > 0

  // Before the player types (#1337): the courses they've played, and an intro
  // written from the last one and their own club distances. Same 500-round
  // read as the Rounds page, so the cache is shared.
  const rounds = useRounds(500)
  const played = groupPlayedCourses(rounds.data ?? []).slice(0, PLAYED_ROWS)
  const playedIds = played.map((c) => c.courseId)
  const playedHoles = useQuery({
    queryKey: ['plan-played-holes', playedIds],
    enabled: playedIds.length > 0,
    queryFn: async () => {
      const { data, error } = await getHoleCoordsForCourses(supabase, playedIds)
      if (error) throw error
      return data ?? []
    },
  })
  const playedRows = playedHoles.data
    ? rankPlanCourses(played.map((c) => ({ ...c, id: c.courseId })), playedHoles.data, new Set(playedIds))
    : played.map((c) => ({ ...c, id: c.courseId, holeCount: 0, mappedCount: 0, unknown: true as const }))
  const lastHoles = useHolesForCourse(played[0]?.courseId)
  const dispersion = useClubDispersion(user?.id)
  const clubYards = new Map<string, number>()
  for (const [club, d] of dispersion.byClub) if (d.medianDistanceYards != null) clubYards.set(club, d.medianDistanceYards)
  const introReady = !rounds.isLoading && !dispersion.loading && !(played.length > 0 && lastHoles.isLoading)
  const intro = planIntroLine({
    last: played[0] ? { courseName: played[0].name, playedAt: played[0].lastPlayedAt } : null,
    holes: lastHoles.data ?? [],
    clubYards,
    clubFor: (yards) => dispersion.selectClub(yards)?.club ?? null,
  })

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="font-serif text-caddie-ink" style={{ fontSize: 28, fontWeight: 500, lineHeight: 1.15 }}>
        Plan a round
      </h1>
      <p
        className="font-serif text-caddie-ink-dim"
        style={{
          fontSize: 17,
          fontStyle: 'italic',
          lineHeight: 1.4,
          marginTop: 6,
          marginBottom: 18,
          visibility: introReady ? 'visible' : 'hidden',
        }}
      >
        {intro.map((part, i) =>
          part.strong ? (
            <b key={i} className="text-caddie-ink" style={{ fontWeight: 500 }}>
              {part.text}
            </b>
          ) : (
            part.text
          ),
        )}
      </p>

      <input
        type="text"
        placeholder="Search courses…"
        aria-label="Search courses"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="w-full bg-caddie-surface text-caddie-ink"
        style={{ border: '1px solid #9F9580', borderRadius: 3, height: 44, padding: '0 14px', fontSize: 15 }}
      />

      {hasQuery && (
        <div style={{ marginTop: 14 }}>
          {isLoading && (
            <div className="text-caddie-ink-dim" style={{ padding: '14px 0', fontSize: 13 }}>
              Searching…
            </div>
          )}

          {!isLoading && courses.length === 0 && (
            <div className="text-caddie-ink-dim" style={{ padding: '14px 0', fontSize: 13 }}>
              No courses found.
            </div>
          )}

          {!isLoading &&
            rows.map((c) => {
              const counts = 'counts' in c ? null : c
              const where = [c.city, c.state].filter(Boolean).join(', ')
              const unmapped = counts != null && counts.mappedCount === 0
              const mapped = mappedLabel(counts)
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => navigate(`/plan/${c.id}/1`)}
                  className="block w-full text-left transition-colors hover:bg-caddie-surface"
                  style={{ padding: '12px 4px', borderTop: '1px solid #D9D2BF' }}
                >
                  <div className={unmapped ? 'text-caddie-ink-dim' : 'text-caddie-ink'} style={{ fontSize: 15, fontWeight: 500 }}>
                    {c.name}
                  </div>
                  <div className={unmapped ? 'text-caddie-ink-mute' : 'text-caddie-ink-dim'} style={{ fontSize: 13, marginTop: 2 }}>
                    {[where, mapped].filter(Boolean).join(' · ')}
                  </div>
                  {c.closed_reason && (
                    <div className="text-caddie-warn" style={{ fontSize: 12, marginTop: 2 }}>
                      {MAY_BE_CLOSED}
                    </div>
                  )}
                  {counts?.played && (
                    <div className="font-serif text-caddie-ink" style={{ fontSize: 14, fontStyle: 'italic', marginTop: 2 }}>
                      You&rsquo;ve played here
                    </div>
                  )}
                </button>
              )
            })}
        </div>
      )}

      {!hasQuery && playedRows.length > 0 && (
        <section style={{ marginTop: 26 }}>
          <h2 className="font-serif text-caddie-ink" style={{ fontSize: 22, fontWeight: 500, marginBottom: 6 }}>
            Courses you&rsquo;ve played
          </h2>
          {playedRows.map((c) => {
            const counts = 'unknown' in c ? null : c
            const unmapped = counts != null && counts.mappedCount === 0
            const where = [c.city, c.state].filter(Boolean).join(', ')
            const meta = [where, mappedLabel(counts), `${c.rounds} round${c.rounds === 1 ? '' : 's'}`]
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => navigate(`/plan/${c.id}/1`)}
                className="flex w-full items-center justify-between text-left transition-colors hover:bg-caddie-surface"
                style={{ padding: '12px 4px', borderTop: '1px solid #D9D2BF', gap: 14 }}
              >
                <div className="min-w-0">
                  <div className={unmapped ? 'text-caddie-ink-dim' : 'text-caddie-ink'} style={{ fontSize: 15, fontWeight: 500 }}>
                    {c.name}
                  </div>
                  <div className={unmapped ? 'text-caddie-ink-mute' : 'text-caddie-ink-dim'} style={{ fontSize: 13, marginTop: 2 }}>
                    {meta.filter(Boolean).join(' · ')}
                  </div>
                </div>
                {c.lastScore && (
                  <div className="shrink-0 text-right text-caddie-ink-dim" style={{ fontSize: 12 }}>
                    <div
                      className={`font-serif tabular ${c.lastScore.nineHoles ? 'text-caddie-ink-dim' : 'text-caddie-ink'}`}
                      style={{ fontSize: 20, fontWeight: 500 }}
                    >
                      {c.lastScore.score}
                    </div>
                    {shortPlayedDate(c.lastScore.playedAt)}
                    {c.lastScore.nineHoles && ', 9 holes'}
                  </div>
                )}
              </button>
            )
          })}
        </section>
      )}
    </div>
  )
}

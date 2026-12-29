import { useCallback, useEffect, useState } from 'react'
import { useFocusEffect, usePathname } from 'expo-router'
import { overlayQueuedScores, resumeHoleFromScores, resumeHoleNumber } from '@oga/core'
import { listHoleScorePatches } from '../lib/db'
import { supabase } from '../lib/supabase'
import { useAuth } from './useAuth'
import { dropRoundCaches, isNetworkFailure, noNetwork, offlineKeys, readCache, writeCache } from '../lib/offlineCache'

export interface ActiveRound {
  id: string
  courseName: string
  currentHole: number
  /** Holes with a score; absent on a banner cached before it was kept. */
  holesPlayed?: number
}

type CachedActiveRound = ActiveRound & { playedAt: string }

// The hole a live round reopens on. Fetches ALL hole_scores (not just scored
// ones): the round's hole rows are batch-created at round start, so their
// hole numbers give resumeHoleNumber the round's true hole count to clamp
// against, unless the round stores its count (#727). A failed fetch reads as
// a fresh round (hole 1). Scores still queued on the phone win over the server's
// (#1812); read first, so one that syncs meanwhile is in one or the other.
type HoleRow = { number: number; score: number | null; finished_at: string | null }

async function fetchHoleRows(roundId: string): Promise<HoleRow[]> {
  const queued = await listHoleScorePatches().catch(() => [])
  const { data: hs } = await supabase
    .from('hole_scores')
    .select('id, score, finished_at, holes(number)')
    .eq('round_id', roundId)
  const rows = overlayQueuedScores((hs ?? []) as Array<{
    id: string
    score: number | null
    finished_at: string | null
    holes?: { number?: number | null } | null
  }>, queued)
  return rows.flatMap((row) =>
    typeof row.holes?.number === 'number'
      ? [{ number: row.holes.number, score: row.score, finished_at: row.finished_at }]
      : [],
  )
}

export async function fetchResumeHole(roundId: string, holeCount: number | null): Promise<number> {
  return resumeHoleNumber(await fetchHoleRows(roundId), holeCount)
}

// The same pick from the round as this phone last held it (useHoleData keeps
// that cache in step with play), for a reopen without signal (#1850). null =
// no cached copy.
type CachedRound = {
  round: { hole_count: number | null }
  holes: Array<{ id: string; number: number }>
  holeScores: Array<{ id: string; hole_id: string; score: number | null; finished_at: string | null }>
}

export async function cachedResume(
  userId: string,
  roundId: string,
): Promise<{ hole: number; holesPlayed: number } | null> {
  const saved = await readCache<CachedRound>(offlineKeys.round(userId, roundId))
  if (!saved?.holes || !saved.holeScores) return null
  const holeScores = overlayQueuedScores(saved.holeScores, await listHoleScorePatches().catch(() => []))
  return {
    hole: resumeHoleFromScores(saved.holes, holeScores, saved.round.hole_count),
    holesPlayed: holeScores.filter((r) => (r.score ?? 0) > 0).length,
  }
}

// Active = not finalized (completed_at IS NULL) AND no score yet
// (total_score IS NULL) AND played_at within the last day, so a round
// abandoned a week ago doesn't haunt the home screen forever. completed_at
// is the canonical finalized flag; the total_score guard also keeps seeded
// past rounds (scored, but no completed_at) out of the banner.
// The current hole is resumeHoleNumber's pick — the hole the player was
// actually on, mid-hole included (#902) — so resuming jumps back to where
// they left off, not hole 1. `undefined` = the load was cancelled.
async function loadActiveRound(
  userId: string,
  offline: boolean,
  live: () => boolean,
): Promise<ActiveRound | null | undefined> {
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10)
  const cacheKey = offlineKeys.activeRound(userId)
  // Offline (#993): show the last banner this device saw, under the
  // same one-day window as the query. The banner is only written from Home,
  // so its hole is where the player was when they last left Home; the round's
  // own cache follows play, so the hole comes from it when there (#1850).
  const cachedRound = async () => {
    const cached = await readCache<CachedActiveRound>(cacheKey)
    if (!cached || cached.playedAt < oneDayAgo) return null
    const now = await cachedResume(userId, cached.id)
    return now ? { ...cached, currentHole: now.hole, holesPlayed: now.holesPlayed } : cached
  }
  // Signed in from the stored session (#1005): the query would first
  // wait out auth-js's failed refresh, so skip it. With no network at all it
  // would only fail after its retries, and Home would draw Start live round
  // over an active round meanwhile (#1869).
  if (offline || (await noNetwork())) return cachedRound()
  const { data, error, status } = await supabase
    .from('rounds')
    .select('id, played_at, course_id, hole_count, courses(name)')
    .eq('user_id', userId)
    .is('completed_at', null)
    .is('total_score', null)
    .gte('played_at', oneDayAgo)
    .order('played_at', { ascending: false })
    .limit(1)
  if (!live()) return undefined
  if (error && isNetworkFailure(error, status)) return cachedRound()
  if (error || !data?.[0]) {
    // No active round: drop every cached round of this user.
    if (!error) void dropRoundCaches(userId, () => true)
    return null
  }
  const round = data[0] as {
    id: string
    played_at: string
    course_id: string
    hole_count: number | null
    courses?: { name: string | null } | null
  }
  const rows = await fetchHoleRows(round.id)
  if (!live()) return undefined
  const found: CachedActiveRound = {
    id: round.id,
    courseName: round.courses?.name ?? 'Round',
    currentHole: resumeHoleNumber(rows, round.hole_count),
    holesPlayed: rows.filter((r) => (r.score ?? 0) > 0).length,
    playedAt: round.played_at,
  }
  // Sequential: the drop reads the banner entry back.
  void writeCache(cacheKey, found).then(() =>
    dropRoundCaches(userId, (roundId) => roundId !== round.id),
  )
  return found
}

// Runs the load and keeps the latest answer; the returned cleanup cancels it.
function startLoad(
  userId: string | undefined,
  offline: boolean,
  set: (round: ActiveRound | null) => void,
): (() => void) | undefined {
  if (!userId) return
  let active = true
  void loadActiveRound(userId, offline, () => active).then((round) => {
    if (active && round !== undefined) set(round)
  })
  return () => {
    active = false
  }
}

// Re-runs every time the host screen gains focus. Without that,
// deleting the active round from the hole/end-round screens left a
// stale banner on home until the app reloaded. `undefined` until the first
// answer, so Home can hold the banner's place rather than draw Start live
// round and swap it (#1802); later loads keep the last answer meanwhile.
export function useActiveRound(): ActiveRound | null | undefined {
  const { user, offline } = useAuth()
  const [activeRound, setActiveRound] = useState<ActiveRound | null | undefined>(undefined)
  useFocusEffect(
    useCallback(() => startLoad(user?.id, offline, setActiveRound), [user?.id, offline]),
  )
  return activeRound
}

// For the tab bar's Play button (#1535), which sits outside every screen and
// so never gains focus: re-runs on each route change instead, so leaving a
// live round (or ending one) updates Play / Resume.
export function useActiveRoundOnRoute(): ActiveRound | null {
  const { user, offline } = useAuth()
  const pathname = usePathname()
  const [activeRound, setActiveRound] = useState<ActiveRound | null>(null)
  useEffect(() => startLoad(user?.id, offline, setActiveRound), [user?.id, offline, pathname])
  return activeRound
}

import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getRoundsWithDetails } from '@oga/supabase'
import { supabase } from '../lib/supabase'
import {
  computeDetailedStats,
  DEFAULT_HANDICAP,
  type DetailedRound,
  type DetailedStats,
  wholeRoundWindow,
} from '@oga/core'
import { useAuth } from './useAuth'
import { useProfile } from './useProfile'

export function useDetailedStats(limit: number): {
  data: DetailedStats | null
  isLoading: boolean
  error: Error | null
  /** No rounds ever loaded: the fetch failed, or is paused offline (#1819). */
  failed: boolean
  retry: () => void
  rounds: DetailedRound[]
} {
  const { user } = useAuth()
  const profile = useProfile()
  const handicap = profile.data?.handicap_index ?? DEFAULT_HANDICAP

  const query = useQuery({
    queryKey: ['detailed-stats', user?.id, limit],
    enabled: !!user,
    queryFn: async (): Promise<DetailedRound[]> => {
      const { data, error } = await getRoundsWithDetails(supabase, user!.id, limit * 2)
      if (error) throw error
      // The Supabase types for nested joins (rounds → hole_scores → holes/shots)
      // come back as a narrow inferred shape (no created_at on shots, no notes
      // on the round) because the select uses ROUND_COLUMNS / SHOT_COLUMNS.
      // computeDetailedStats only reads the SG-relevant columns those lists
      // include; the via-`unknown` cast acknowledges the structural mismatch
      // without forcing the generated DetailedRound type to drop fields.
      return (data ?? []) as unknown as DetailedRound[]
    },
  })

  // The window runs back to the limit-th WHOLE round, as on mobile (#1222).
  // 2× buffer: a player with more than `limit` partials in their last
  // 2×limit rounds gets a shorter window.
  const rounds = useMemo(() => wholeRoundWindow(query.data ?? [], limit), [query.data, limit])
  // computeDetailedStats walks every shot in every round (O(N×shots)) — wrap
  // in useMemo so it doesn't re-run on parent renders unrelated to the data.
  // Returns null while the rounds or the profile load (until the profile
  // lands the baseline would be the default 15, then jump: #1197) and when
  // there are zero rounds; consumers MUST gate EmptyState on !isLoading
  // first to avoid flashing the empty state during fetch.
  const data = useMemo(
    () => (rounds.length > 0 && !profile.isLoading ? computeDetailedStats(rounds, handicap) : null),
    [rounds, handicap, profile.isLoading],
  )

  return {
    data,
    // A Try again after a failed first load refetches from the error status,
    // which isLoading (pending only) would miss.
    isLoading: (query.data === undefined && query.isFetching) || profile.isLoading,
    error: (query.error as Error | null) ?? null,
    // React Query pauses an offline fetch instead of failing it, and keeps
    // the last rounds when a refetch fails: only a first load counts here.
    failed: query.data === undefined && !query.isFetching && (query.isError || query.isPaused),
    retry: () => void query.refetch(),
    rounds,
  }
}

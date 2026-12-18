import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isStaleEmptyRound } from '@oga/core'
import {
  createRound,
  deleteRound,
  getRecentRounds,
  getRound,
  getRounds,
} from '@oga/supabase'
import type { Database } from '@oga/supabase'
import { supabase } from '../lib/supabase'
import { useAuth } from './useAuth'

type RoundInsert = Database['public']['Tables']['rounds']['Insert']

export function useRounds(limit = 20) {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['rounds', user?.id, limit],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await getRounds(supabase, user!.id, limit)
      if (error) throw error
      // Old rounds with no scored hole stay out of the lists (#1055).
      return data.filter((r) => !isStaleEmptyRound(r))
    },
  })
}

export function useRound(roundId: string | undefined) {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['round', roundId, user?.id],
    enabled: !!roundId && !!user,
    queryFn: async () => {
      const { data, error } = await getRound(supabase, roundId!, user!.id)
      if (error) throw error
      return data
    },
  })
}

// Newest rounds of every kind, as mobile Home and Practice read them (#1922):
// a scores-only round counts for the score average; the SG tiles skip it.
export function useRecentRounds(limit = 10) {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['rounds', user?.id, 'recent', limit],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await getRecentRounds(supabase, user!.id, limit)
      if (error) throw error
      return data
    },
  })
}

export function useCreateRound() {
  const qc = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: async (round: RoundInsert) => {
      const { data, error } = await createRound(supabase, round)
      if (error) throw error
      return data
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rounds', user?.id] }),
  })
}

export function useDeleteRound() {
  const qc = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: async (roundId: string) => {
      if (!user) throw new Error('Not authenticated')
      const { error } = await deleteRound(supabase, roundId, user.id)
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['rounds', user?.id] })
      qc.invalidateQueries({ queryKey: ['sg', user?.id] })
      qc.invalidateQueries({ queryKey: ['detailed-stats', user?.id] })
    },
  })
}

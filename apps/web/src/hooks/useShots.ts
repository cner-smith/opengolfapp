import { useCallback, useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { holeScoreAfterDelete, withoutShot } from '@oga/core'
import { createShot, createShots, getShotsForRound, updateShot } from '@oga/supabase'
import type { Database } from '@oga/supabase'
import { supabase } from '../lib/supabase'
import { useAuth } from './useAuth'

type ShotInsert = Database['public']['Tables']['shots']['Insert']
type ShotUpdate = Database['public']['Tables']['shots']['Update']

// getShotsForRound's narrow column list matches every consumer of this
// hook (no one reads created_at). Cast the inferred narrow shape back to
// the canonical ShotRow so the call sites — ShotEntryModal's startEdit,
// the round map's categorizeShot — keep their existing types.
type ShotRow = Database['public']['Tables']['shots']['Row']

export function useShotsForRound(roundId: string | undefined) {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['shots', 'round', roundId, user?.id],
    enabled: !!roundId && !!user,
    queryFn: async () => {
      const { data, error } = await getShotsForRound(supabase, roundId!, user!.id)
      if (error) throw error
      return (data ?? []) as unknown as ShotRow[]
    },
  })
}

// Shot mutations also bust the round summary + detailed stats so SG and
// per-shot derived numbers refresh after a save.
function invalidateShotMutationKeys(
  qc: ReturnType<typeof useQueryClient>,
  roundId: string | undefined,
) {
  qc.invalidateQueries({ queryKey: ['shots', 'round', roundId] })
  qc.invalidateQueries({ queryKey: ['round', roundId] })
  qc.invalidateQueries({ queryKey: ['detailed-stats'] })
}

export function useCreateShot(roundId: string | undefined) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (shot: ShotInsert) => {
      const { data, error } = await createShot(supabase, shot)
      if (error) throw error
      return data
    },
    onSuccess: () => invalidateShotMutationKeys(qc, roundId),
  })
}

// A hole's reviewed shots in one request: Postgres writes every row or none,
// so a failure can't leave the hole half-saved (#1040).
export function useCreateShots(roundId: string | undefined) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (shots: ShotInsert[]) => {
      const { error } = await createShots(supabase, shots)
      if (error) throw error
    },
    onSuccess: () => invalidateShotMutationKeys(qc, roundId),
  })
}

export function useUpdateShot(roundId: string | undefined) {
  const qc = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: ShotUpdate }) => {
      if (!user) throw new Error('Not authenticated')
      const { data, error } = await updateShot(supabase, id, updates, user.id)
      if (error) throw error
      return data
    },
    onSuccess: () => invalidateShotMutationKeys(qc, roundId),
  })
}

// The shot RPCs also re-tally hole_scores, which has its own key.
function invalidateRpcKeys(qc: ReturnType<typeof useQueryClient>, roundId: string | undefined) {
  invalidateShotMutationKeys(qc, roundId)
  qc.invalidateQueries({ queryKey: ['hole-scores', roundId] })
}

// delete_shot renumbers the later shots and re-tallies the hole score in one
// transaction, as mobile's Remove does.
export function useDeleteShot(roundId: string | undefined) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc('delete_shot', { p_shot_id: id })
      if (error) throw error
    },
    onSuccess: () => invalidateRpcKeys(qc, roundId),
  })
}

// insert_shot puts a shot after another, renumbers the later ones and adds a
// stroke to the hole score.
export function useInsertShot(roundId: string | undefined) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (args: {
      id: string
      afterShotId: string
      start: { lat: number; lng: number }
      distanceToTarget: number | null
    }) => {
      const { error } = await supabase.rpc('insert_shot', {
        p_id: args.id,
        p_after_shot_id: args.afterShotId,
        p_start_lat: args.start.lat,
        p_start_lng: args.start.lng,
        p_distance_to_target: args.distanceToTarget,
      })
      if (error) throw error
    },
    onSuccess: () => invalidateRpcKeys(qc, roundId),
  })
}

type HoleScoreCache = Parameters<typeof holeScoreAfterDelete>[0] & { id: string }

// Remove with a 5 s Undo (#1702, as mobile): the shot and the hole score read
// as delete_shot will leave them (cached, so map and scorecard agree), but the
// RPC only runs when the slip goes, or when anything else is saved first
// (flush), or the page unmounts. Undo puts the cached rows back.
export function useUndoableRemoveShot(roundId: string | undefined, onError: (err: unknown) => void) {
  const qc = useQueryClient()
  const [slip, setSlip] = useState<{ id: string; label: string } | null>(null)
  const pending = useRef<{ id: string; saved: [QueryKey, unknown][] } | null>(null)
  const timer = useRef<number | null>(null)
  const inflight = useRef<Promise<void>>(Promise.resolve())
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError
  const keys = [['shots', 'round', roundId], ['hole-scores', roundId]]

  const take = useCallback(() => {
    const p = pending.current
    if (timer.current != null) window.clearTimeout(timer.current)
    timer.current = null
    pending.current = null
    setSlip(null)
    return p
  }, [])

  const flush = useCallback((): Promise<void> => {
    const p = take()
    if (p) {
      inflight.current = inflight.current.then(async () => {
        const { error } = await supabase.rpc('delete_shot', { p_shot_id: p.id })
        if (error) {
          for (const [k, d] of p.saved) qc.setQueryData(k, d)
          onErrorRef.current(error)
        }
        invalidateRpcKeys(qc, roundId)
      })
    }
    return inflight.current
  }, [take, qc, roundId])

  const remove = useCallback(
    async (id: string) => {
      await flush()
      await Promise.all(keys.map((queryKey) => qc.cancelQueries({ queryKey })))
      const saved = keys.flatMap((queryKey) => qc.getQueriesData({ queryKey }))
      let label = 'Shot removed.'
      let gone: { row: ShotRow; remaining: number } | null = null
      qc.setQueriesData<ShotRow[]>({ queryKey: keys[0] }, (rows) => {
        const row = rows?.find((r) => r.id === id)
        if (!rows || !row) return rows
        label = `Shot ${row.shot_number} removed.`
        const next = withoutShot(rows, id)
        gone = { row, remaining: next.filter((r) => r.hole_score_id === row.hole_score_id).length }
        return next
      })
      const g = gone as { row: ShotRow; remaining: number } | null
      if (g) {
        qc.setQueriesData<HoleScoreCache[]>({ queryKey: keys[1] }, (rows) =>
          rows?.map((hs) => (hs.id === g.row.hole_score_id ? holeScoreAfterDelete(hs, g.row, g.remaining) : hs)),
        )
      }
      pending.current = { id, saved }
      setSlip({ id, label })
      timer.current = window.setTimeout(() => void flush(), 5000)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [flush, qc, roundId],
  )

  const undo = useCallback(() => {
    const p = take()
    if (p) for (const [k, d] of p.saved) qc.setQueryData(k, d)
  }, [take, qc])

  useEffect(() => () => void flush(), [flush])

  return { slip, remove, undo, flush }
}

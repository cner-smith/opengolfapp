import { supabase } from './supabase'

// The (app) layout's onboarding gate read, started early (ONB-11): the
// post-login splash kicks it off so the splash covers the load instead of a
// spinner after it. The layout takes the in-flight read if there is one
// (once: a retry reads afresh), otherwise it reads now.
function query(userId: string) {
  return Promise.resolve(
    supabase.from('profiles').select('onboarding_completed').eq('id', userId).maybeSingle(),
  )
}
export type ProfileGateRead = Awaited<ReturnType<typeof query>>

const inflight = new Map<string, Promise<ProfileGateRead>>()

export function prefetchProfileGate(userId: string): Promise<ProfileGateRead> {
  const read = inflight.get(userId) ?? query(userId)
  inflight.set(userId, read)
  return read
}

export function takeProfileGate(userId: string): Promise<ProfileGateRead> {
  const read = inflight.get(userId)
  inflight.delete(userId)
  return read ?? query(userId)
}

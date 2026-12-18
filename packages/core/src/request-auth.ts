// supabase-js sends the anon key as the bearer whenever auth.getSession() has
// no session (`_getAccessToken` falls back to the key), which is what a failed
// token refresh leaves. RLS then answers a read with [] and an update with
// 0 rows, no error, so the caller reads "no shots on the server" or "row gone"
// (#1892). The app makes no data request while signed out, so a PostgREST
// request carrying the anon bearer is always that case and must not be sent.
// Auth's own requests (/auth/v1/) carry the anon bearer by design.
export function isAnonDataRequest(url: string, authorization: string | null, anonKey: string): boolean {
  return url.includes('/rest/v1/') && authorization === `Bearer ${anonKey}`
}

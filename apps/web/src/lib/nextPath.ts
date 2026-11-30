// Where to land after sign-in (a link from the round-summary email opens a
// round while signed out). Only same-site paths. Parse rather than check the
// prefix: the URL parser drops tabs and newlines and reads "\" as "/", so
// "/\t/evil.com" is "//evil.com" to a browser. The parsed path is checked
// too: dot segments can leave one starting "//" ("/.//evil.com").
const BASE = 'https://oga.invalid'

export function safeNextPath(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith('/')) return null
  try {
    const u = new URL(raw, BASE)
    const path = u.pathname + u.search + u.hash
    return u.origin === BASE && !path.startsWith('//') ? path : null
  } catch {
    return null
  }
}

/** The sign-in URL that comes back to `path` afterwards. */
export function loginPathFor(path: string): string {
  return safeNextPath(path) ? `/login?next=${encodeURIComponent(path)}` : '/login'
}

// Google sign-in leaves the site and comes back on /auth/callback, whose URL
// is matched against the auth redirect allow-list; the destination rides in
// sessionStorage instead of the query.
const KEY = 'oga.nextPath'

export function rememberNextPath(path: string | null): void {
  try {
    if (path) sessionStorage.setItem(KEY, path)
    else sessionStorage.removeItem(KEY)
  } catch {
    // Storage blocked: sign-in still works, it just lands on the dashboard.
  }
}

export function takeNextPath(): string | null {
  try {
    const p = sessionStorage.getItem(KEY)
    sessionStorage.removeItem(KEY)
    return safeNextPath(p)
  } catch {
    return null
  }
}

// Where to land after sign-in (a link from the round-summary email opens a
// round while signed out). Only same-site paths: "//evil.com" and "/\evil.com"
// are other sites to a browser.
export function safeNextPath(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return null
  return raw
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

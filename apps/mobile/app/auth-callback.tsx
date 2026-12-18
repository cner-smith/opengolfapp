import { useEffect, useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import * as Linking from 'expo-linking'
import { supabase } from '../lib/supabase'
import { TYPE } from '../lib/typography'

// Deep-link target for email confirmation (signup sends
// `emailRedirectTo: oga://auth-callback`). GoTrue verifies the token
// server-side, then redirects here with a PKCE `?code=` (flowType 'pkce' in
// lib/supabase.ts) in the QUERY string → exchangeCodeForSession. Query params
// survive the mail-app → browser → oga:// handoff that strips URL fragments on
// some iOS chains (#509 field reports).
//
// Only a code is accepted. exchangeCodeForSession needs the code verifier this
// install stored when it started the sign-up (auth-js refuses without one, and
// GoTrue checks it against the flow), so a link from a flow this app didn't
// start can't sign it in. Session tokens in a `#` fragment (the old implicit
// flow) are ignored: any web page could open oga://auth-callback#access_token=…
// with someone else's tokens and sign a signed-out phone into that account.
//
// GoTrue confirmed the email BEFORE redirecting, so if no code arrives (the
// observed stuck case) the account almost certainly works — the fallback UI
// sends the user to sign in normally rather than hanging on "Confirming…".
export default function AuthCallback() {
  const url = Linking.useURL()
  // useURL() subscribes after mount, so when the app is already running it
  // misses the very link that routed here; route params carry the query
  // either way (#917). The URL is still read for an error in the # fragment.
  const params = useLocalSearchParams<{ code?: string; error_description?: string }>()
  const handled = useRef(false)
  const [error, setError] = useState<string | null>(null)
  // Payload never arrived (or the URL itself never arrived) — offer the
  // manual sign-in path instead of spinning forever.
  const [fallback, setFallback] = useState(false)

  // Watchdog for the url-never-arrives case; any handled outcome wins the
  // render over it via the message precedence below.
  useEffect(() => {
    const t = setTimeout(() => {
      if (!handled.current) setFallback(true)
    }, 8000)
    return () => clearTimeout(t)
  }, [])

  useEffect(() => {
    if (handled.current || (!url && !params.code && !params.error_description)) return
    const [base, fragment] = (url ?? '').split('#')
    const queryStart = base!.indexOf('?')
    const query = new URLSearchParams(queryStart >= 0 ? base!.slice(queryStart + 1) : '')
    const frag = new URLSearchParams(fragment ?? '')

    const code = params.code ?? query.get('code')
    const errDescription =
      params.error_description ?? query.get('error_description') ?? frag.get('error_description')

    if (code) {
      handled.current = true
      // An Android activity recreate (font / display size change) replays the
      // process's LAUNCH url, landing here again with an already-spent code
      // (#917). Signed in means there's nothing left to confirm.
      supabase.auth.getSession().then(async ({ data }) => {
        if (data.session) {
          router.replace('/(app)')
          return
        }
        const { error: authError } = await supabase.auth.exchangeCodeForSession(code)
        if (authError) {
          // Most common PKCE cause: the code_verifier isn't on this install
          // (link tapped after a reinstall, or minted pre-PKCE). The email
          // is verified regardless — steer to a normal sign-in.
          setError(authError.message)
          return
        }
        router.replace('/(auth)/welcome')
        // handled is already true, so the 8 s watchdog won't fire: a rejection
        // must reach the manual path itself or the screen hangs on Confirming…
      }).catch(() => setFallback(true))
      return
    }

    if (errDescription) {
      handled.current = true
      setError(errDescription)
      return
    }

    // URL arrived carrying neither a code nor an error — the
    // stuck-at-"Confirming…" case from the field. Go straight to the
    // manual path.
    setFallback(true)
  }, [url, params.code, params.error_description])

  const message = error
    ? error
    : fallback
      ? 'This is taking longer than expected. Your email is most likely already confirmed — go back and sign in with your email and password.'
      : 'Confirming your account…'

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F2EEE5', paddingHorizontal: 24 }}>
      <Text
        style={[TYPE.body, { color: '#5C6356', fontSize: 14, textAlign: 'center' }]}
      >
        {message}
      </Text>
      {(error || fallback) && (
        <Pressable onPress={() => router.replace('/(auth)/login')}>
          <Text
            style={[TYPE.body, { fontSize: 13, marginTop: 16, color: '#1F3D2C' }]}
          >
            Back to sign in
          </Text>
        </Pressable>
      )}
    </View>
  )
}

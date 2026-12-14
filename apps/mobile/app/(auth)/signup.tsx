import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useEffect, useRef, useState } from 'react'
import {
  AppState,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native'
import { Link, useRouter } from 'expo-router'
import * as Linking from 'expo-linking'
import { WebView } from 'react-native-webview'
import { authErrorWords, isValidUsername, type AuthErrorWords } from '@oga/core'
import { OAuthButtons } from '../../components/auth/OAuthButtons'
import { AuthInput, AuthTitle, CaptchaWait, ErrorLine, FieldLabel, Masthead, PasswordInput } from '../../components/auth/AuthFields'
import { Entrance } from '../../components/ui/Entrance'
import { WEB_URL } from '../../lib/webLinks'
import { useShake } from '../../components/ui/useShake'
import { haptic } from '../../lib/haptics'
import Animated from 'react-native-reanimated'
import { supabase } from '../../lib/supabase'
import { TYPE } from '../../lib/typography'
import { Key, KeyText, PaperSurface } from '../../components/paper/Paper'
import { PaperTile } from '../../components/paper/Section'
import { FONT_CAP, P } from '../../components/paper/tokens'

const TURNSTILE_SITE_KEY = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY

export default function Signup() {
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const [username, setUsername] = useState('')
  // The hint turns red once the name has been left (or submitted) bad.
  const [usernameTouched, setUsernameTouched] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<AuthErrorWords | null>(null)
  const shake = useShake()
  const [loading, setLoading] = useState(false)
  const [captchaToken, setCaptchaToken] = useState<string | null>(null)
  const usernameRef = useRef<TextInput>(null)
  const emailRef = useRef<TextInput>(null)
  const passwordRef = useRef<TextInput>(null)
  const [submitted, setSubmitted] = useState(false)
  // Self-clearing "check your email" state (#509 field report): the deep
  // link back into the app is the happy path, but it dies in in-app mail
  // browsers and can't fire at all when the user confirms on another
  // device — GoTrue confirms server-side either way, so the account works
  // while this screen sits forever. Fallback: silently try
  // signInWithPassword (we still hold both credentials) whenever the app
  // returns to foreground — the natural "just confirmed in Mail" moment —
  // plus a manual "I've confirmed it" button. Fails "Email not confirmed"
  // until the link is tapped, succeeds right after.
  const [checking, setChecking] = useState(false)
  const [confirmHint, setConfirmHint] = useState<string | null>(null)
  // Turnstile tokens are single-use; remounting the widget (key bump)
  // mints the next one for the next attempt.
  const [captchaNonce, setCaptchaNonce] = useState(0)
  // The widget page has loaded (a remount for a fresh token starts it again).
  const [captchaLoaded, setCaptchaLoaded] = useState(false)
  // Refs so the AppState listener and attempt logic never read stale
  // closure state.
  const captchaTokenRef = useRef<string | null>(null)
  const attemptInFlightRef = useRef(false)
  const wantAttemptRef = useRef(false)
  // Auto attempts (foreground returns) keep a minimum spacing so a user
  // fidgeting between apps can't burn GoTrue's auth rate budget on
  // speculative pre-confirmation attempts — getting rate-limited on the
  // REAL attempt would reproduce the stuck screen this exists to fix.
  // The manual button is exempt (explicit user intent).
  const lastAutoAttemptAtRef = useRef(0)

  const captchaEnabled = Boolean(TURNSTILE_SITE_KEY)
  const canSubmit = !loading && (!captchaEnabled || captchaToken !== null)
  // ONB-03: the moment the key becomes possible is felt (it rises, Key), and
  // the first token over an empty form puts the cursor in the name field.
  const wasReady = useRef(canSubmit)
  useEffect(() => {
    if (canSubmit && !wasReady.current) haptic('tick')
    wasReady.current = canSubmit
  }, [canSubmit])
  const focusedOnToken = useRef(false)
  useEffect(() => {
    if (submitted || !captchaToken || focusedOnToken.current) return
    focusedOnToken.current = true
    if (username === '' && email === '' && password === '') usernameRef.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the first token only
  }, [captchaToken])
  const usernameBad = usernameTouched && !isValidUsername(username.trim())

  async function tryConfirmSignIn(manual: boolean) {
    if (attemptInFlightRef.current) return
    if (!manual && Date.now() - lastAutoAttemptAtRef.current < 20_000) return
    const token = captchaTokenRef.current
    if (captchaEnabled && !token) {
      // No token yet (widget still minting after the last attempt consumed
      // one) — remember the intent; the token-arrival effect fires us.
      // Deliberately NOT stamped as an attempt — the queued retry must not
      // be suppressed by the auto-attempt interval.
      wantAttemptRef.current = true
      return
    }
    if (!manual) lastAutoAttemptAtRef.current = Date.now()
    attemptInFlightRef.current = true
    wantAttemptRef.current = false
    if (manual) setChecking(true)
    // Consume the token up front — single-use either way — and remount the
    // widget so the next attempt has a fresh one.
    captchaTokenRef.current = null
    setCaptchaToken(null)
    setCaptchaNonce((n) => n + 1)
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
      options: {
        ...(token ? { captchaToken: token } : {}),
      },
    })
    attemptInFlightRef.current = false
    setChecking(false)
    if (!signInError) {
      // Confirmed — same hand-off as login (#500 splash route).
      router.replace('/(auth)/welcome')
      return
    }
    // "Email not confirmed" is the expected pre-confirmation result; stay
    // quiet on auto attempts, give feedback on the button. Other failures
    // (network, captcha, rate limit) show their real message — masking
    // them as "not confirmed" would misdirect the user.
    if (manual) {
      setConfirmHint(
        signInError.message.toLowerCase().includes('not confirmed')
          ? 'Not confirmed yet — tap the link in your email, then try again.'
          : signInError.message,
      )
    }
  }

  // Foreground return is the natural "I just confirmed in my mail app"
  // moment — attempt (or queue) a silent sign-in.
  useEffect(() => {
    if (!submitted) return
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void tryConfirmSignIn(false)
    })
    return () => sub.remove()
    // tryConfirmSignIn is redefined every render; listing it would
    // re-subscribe the listener per render. Its mutable inputs are refs;
    // the state it reads (email/password) can't change once submitted —
    // the form is unmounted — so the captured closure stays correct.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submitted])

  // A queued attempt (foreground arrived before the widget minted a token)
  // fires as soon as the fresh token lands.
  useEffect(() => {
    if (submitted && captchaToken && wantAttemptRef.current) {
      void tryConfirmSignIn(false)
    }
    // tryConfirmSignIn omitted for the same reason as the AppState effect
    // above — per-render identity, and its closure inputs are stable
    // after submit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submitted, captchaToken])

  async function handleSubmit() {
    // The signup trigger swaps any other name for user_<id> (#1752); stop
    // here, before the single-use captcha token is spent.
    if (!isValidUsername(username.trim())) {
      setUsernameTouched(true)
      return
    }
    setLoading(true)
    setError(null)
    const { error: signUpError } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { username: username.trim() },
        // Deep link the confirmation email back into the app (handled by
        // app/auth-callback.tsx). Without this, GoTrue falls back to the
        // project Site URL (a localhost/web URL) and never returns to mobile.
        emailRedirectTo: Linking.createURL('auth-callback'),
        ...(captchaToken ? { captchaToken } : {}),
      },
    })
    setLoading(false)
    if (signUpError) {
      // ONB-04: in words; the field it's about goes brick and shakes.
      const words = authErrorWords(signUpError)
      setError(words)
      haptic('penalty')
      if (words.field) shake.shake()
      captchaTokenRef.current = null
      setCaptchaToken(null)
      // Token was consumed by the failed attempt — remount the widget so a
      // fresh one can mint; otherwise Create account stays disabled (same
      // single-use mechanism as the check-email screen + login).
      setCaptchaNonce((n) => n + 1)
      return
    }
    // Email confirmation is required, so signUp returns no session yet. Show a
    // "check your email" state rather than routing into the app; the link
    // deep-links back in via app/auth-callback.tsx once tapped, and the
    // foreground/button sign-in fallback above covers a dead deep link.
    // The signup token was consumed by signUp — drop it so the check-email
    // widget mints a fresh one for the first sign-in attempt.
    captchaTokenRef.current = null
    setCaptchaToken(null)
    setSubmitted(true)
  }

  if (submitted) {
    return (
      <PaperSurface style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 }}>
        <PaperTile style={{ width: '100%' }} innerStyle={{ padding: 20 }}>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 26, lineHeight: 32, marginBottom: 12, color: P.ink }]}>
            Check your email
          </Text>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 14, lineHeight: 20, color: P.inkDim }]}>
            We sent a confirmation link to {email}. Open it on this device to
            finish setting up your account — or confirm anywhere and come back
            here.
          </Text>
          {captchaEnabled && (
            <WebView
              key={captchaNonce}
              source={{ uri: `https://oga.golf/captcha.html?siteKey=${encodeURIComponent(TURNSTILE_SITE_KEY ?? '')}` }}
              originWhitelist={['https://*', 'http://*', 'about:blank', 'about:srcdoc']}
              onMessage={(event) => {
                try {
                  const msg = JSON.parse(event.nativeEvent.data)
                  if (msg.type === 'success') {
                    captchaTokenRef.current = msg.token
                    setCaptchaToken(msg.token)
                  } else {
                    captchaTokenRef.current = null
                    setCaptchaToken(null)
                  }
                } catch {
                  // ignore non-JSON WebView messages
                }
              }}
              style={{ height: 65, marginTop: 16, backgroundColor: 'transparent' }}
              scrollEnabled={false}
            />
          )}
          {confirmHint && (
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 13, marginTop: 12, color: P.inkDim }]}>
              {confirmHint}
            </Text>
          )}
          <Key
            tone="primary"
            accessibilityLabel="I've confirmed it"
            onPress={() => void tryConfirmSignIn(true)}
            disabled={checking || (captchaEnabled && !captchaToken)}
            style={{ marginTop: 16 }}
            faceStyle={{ minHeight: 48 }}
          >
            <KeyText tone="primary" bold size={15} disabled={checking || (captchaEnabled && !captchaToken)}>
              {checking ? 'Checking…' : "I've confirmed it"}
            </KeyText>
          </Key>
          <Link
          href="/(auth)/login"
          maxFontSizeMultiplier={FONT_CAP}
          style={[TYPE.body, { color: P.forest, fontSize: 13, marginTop: 14, textAlign: 'center' }]}
        >
          Have an account? Sign in
        </Link>
        </PaperTile>
      </PaperSurface>
    )
  }

  return (
    // Frame insets so a scrolled form (small phone, keyboard up) never runs
    // under the status bar or the nav bar.
    <PaperSurface style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom }}>
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: 'flex-start',
          paddingHorizontal: 24,
          paddingTop: 48,
          paddingBottom: 24,
        }}
        keyboardShouldPersistTaps="handled"
      >
      <Masthead />
      <Entrance index={1}>
      <PaperTile innerStyle={{ padding: 20 }}>
        <AuthTitle sub="Free, open source, and it stays free.">Start your yardage book.</AuthTitle>
        <FieldLabel>What should we call you?</FieldLabel>
        <Animated.View style={error?.field === 'username' ? shake.style : undefined}>
        <AuthInput
          ref={usernameRef}
          invalid={error?.field === 'username'}
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="nickname"
          autoComplete="nickname"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => emailRef.current?.focus()}
          value={username}
          onChangeText={setUsername}
          onBlur={() => setUsernameTouched(username !== '')}
          accessibilityHint="Home greets you by it. 3 to 32 letters or numbers, no spaces."
          marginBottom={6}
        />
        </Animated.View>
        <Text
          maxFontSizeMultiplier={FONT_CAP}
          accessibilityLiveRegion="polite"
          style={[TYPE.body, { color: usernameBad ? P.neg : P.inkDim, fontSize: 12, marginBottom: 14 }]}
        >
          Home greets you by it. 3 to 32 letters or numbers, no spaces.
        </Text>
        <FieldLabel>Email</FieldLabel>
        <Animated.View style={error?.field === 'email' ? shake.style : undefined}>
        <AuthInput
          ref={emailRef}
          invalid={error?.field === 'email'}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="emailAddress"
          autoComplete="email"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => passwordRef.current?.focus()}
          value={email}
          onChangeText={setEmail}
        />
        </Animated.View>
        <FieldLabel>Password</FieldLabel>
        <PasswordInput
          ref={passwordRef}
          textContentType="newPassword"
          passwordRules="minlength: 8;"
          autoComplete="new-password"
          returnKeyType="go"
          onSubmitEditing={() => {
            if (canSubmit) void handleSubmit()
          }}
          value={password}
          onChangeText={setPassword}
          marginBottom={6}
        />
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginBottom: 14 }]}>
          At least 8 characters.
        </Text>
        {captchaEnabled && (
          <WebView
            key={captchaNonce}
            onLoadStart={() => setCaptchaLoaded(false)}
            onLoadEnd={() => setCaptchaLoaded(true)}
            source={{ uri: `https://oga.golf/captcha.html?siteKey=${encodeURIComponent(TURNSTILE_SITE_KEY ?? '')}` }}
            // about:blank + about:srcdoc required for the Turnstile challenge
            // iframe to load inside iOS WKWebView — without them iOS filters the
            // sub-frame and the widget hangs on "Verifying…" (#405). Per
            // Cloudflare's Turnstile mobile-implementation docs.
            originWhitelist={['https://*', 'http://*', 'about:blank', 'about:srcdoc']}
            onMessage={(event) => {
              try {
                const msg = JSON.parse(event.nativeEvent.data)
                if (msg.type === 'success') {
                  captchaTokenRef.current = msg.token
                  setCaptchaToken(msg.token)
                } else {
                  captchaTokenRef.current = null
                  setCaptchaToken(null)
                }
              } catch {
                // ignore non-JSON WebView messages
              }
            }}
            // react-native-webview paints its view #ffffff by default (styles.webView);
            // transparent lets the paper show while Turnstile loads (#1751).
            style={{ height: 65, marginBottom: 14, backgroundColor: 'transparent' }}
            scrollEnabled={false}
          />
        )}
        {error && (
          <ErrorLine
            key={error.text}
            text={error.text}
            action={
              error.action === 'signin'
                ? { label: 'Sign in instead', onPress: () => router.dismissTo({ pathname: '/(auth)/login', params: { email: email.trim() } }) }
                : null
            }
          />
        )}
        <Key
          tone="primary"
          accessibilityLabel="Create account"
          onPress={handleSubmit}
          disabled={!canSubmit}
          faceStyle={{ minHeight: 48 }}
        >
          <KeyText tone="primary" bold size={15} disabled={!canSubmit}>
            {loading ? 'Creating…' : 'Create account'}
          </KeyText>
        </Key>
        {captchaEnabled && !captchaToken && !loading && <CaptchaWait loaded={captchaLoaded} then="create your account" />}
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, lineHeight: 17, marginTop: 10 }]}>
          No ads. How we handle your data is on the{' '}
          <Text
            accessibilityRole="link"
            onPress={() => void Linking.openURL(`${WEB_URL}/privacy`)}
            style={{ color: P.ink, textDecorationLine: 'underline' }}
          >
            Privacy
          </Text>{' '}
          page.
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 18 }}>
          <View style={{ flex: 1, height: 1, backgroundColor: P.line }} />
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginHorizontal: 10 }]}>
            Or
          </Text>
          <View style={{ flex: 1, height: 1, backgroundColor: P.line }} />
        </View>
        <OAuthButtons />
        <Link
          href="/(auth)/login"
          maxFontSizeMultiplier={FONT_CAP}
          style={[TYPE.body, { color: P.forest, fontSize: 13, marginTop: 14, textAlign: 'center' }]}
        >
          Have an account? Sign in
        </Link>
      </PaperTile>
      </Entrance>
      </ScrollView>
    </KeyboardAvoidingView>
    </PaperSurface>
  )
}

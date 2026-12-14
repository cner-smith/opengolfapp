import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useEffect, useRef, useState } from 'react'
import {
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native'
import { Link, useLocalSearchParams, useRouter } from 'expo-router'
import { WebView } from 'react-native-webview'
import { OAuthButtons } from '../../components/auth/OAuthButtons'
import { AuthInput, AuthTitle, CaptchaWait, ErrorLine, FieldLabel, Masthead, PasswordInput } from '../../components/auth/AuthFields'
import { Entrance } from '../../components/ui/Entrance'
import { useShake } from '../../components/ui/useShake'
import { haptic } from '../../lib/haptics'
import { authErrorWords, type AuthErrorWords } from '@oga/core'
import Animated from 'react-native-reanimated'
import { supabase } from '../../lib/supabase'
import { WEB_URL } from '../../lib/webLinks'
import { TYPE } from '../../lib/typography'
import { HardShadow, Key, KeyText, PaperSurface } from '../../components/paper/Paper'
import { PressableTouch } from '../../components/ui/PressableTouch'
import { PaperTile } from '../../components/paper/Section'
import { FONT_CAP, P, R } from '../../components/paper/tokens'

const TURNSTILE_SITE_KEY = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY
// The reset link opens web's /auth/reset, where the new password is set. The
// reset email template carries ?token_hash= (verifyOtp), so the link works in
// any browser; a PKCE ?code= would need this app's stored code verifier.
const RESET_REDIRECT = `${WEB_URL}/auth/reset`

type Mode = 'signin' | 'forgot' | 'sent'

export default function Login() {
  const insets = useSafeAreaInsets()
  const router = useRouter()
  // Sign up's 'Sign in instead' carries the address over (?email=), as on web.
  const params = useLocalSearchParams<{ email?: string }>()
  const [email, setEmail] = useState(params.email ?? '')
  useEffect(() => {
    if (params.email) setEmail(params.email)
  }, [params.email])
  const [password, setPassword] = useState('')
  const [error, setError] = useState<AuthErrorWords | null>(null)
  const shake = useShake()
  const [loading, setLoading] = useState(false)
  const [captchaToken, setCaptchaToken] = useState<string | null>(null)
  const emailRef = useRef<TextInput>(null)
  const passwordRef = useRef<TextInput>(null)
  // Turnstile tokens are single-use; a failed sign-in consumes the token, so
  // the widget must be remounted (key bump) to mint a fresh one — otherwise
  // the submit button stays disabled until the screen remounts. Same pattern
  // as signup's check-email screen introduced in #738.
  const [captchaNonce, setCaptchaNonce] = useState(0)
  // The widget page has loaded (a remount for a fresh token starts it again).
  const [captchaLoaded, setCaptchaLoaded] = useState(false)
  // 'forgot' asks for the password reset email, 'sent' confirms it (web's
  // LoginPage forgot / sent modes).
  const [mode, setMode] = useState<Mode>('signin')
  // 'Send it again' rests for 30 s after each send.
  const [resent, setResent] = useState(false)
  useEffect(() => {
    if (!resent) return
    const t = setTimeout(() => setResent(false), 30_000)
    return () => clearTimeout(t)
  }, [resent])
  // Android back returns to sign in, as the browser's Back does on web.
  useEffect(() => {
    if (mode === 'signin') return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      switchTo('signin')
      return true
    })
    return () => sub.remove()
  }, [mode])

  const captchaEnabled = Boolean(TURNSTILE_SITE_KEY)
  const canSubmit = !loading && (!captchaEnabled || captchaToken !== null) && (mode !== 'forgot' || email.trim() !== '')
  // ONB-03: the moment the key becomes possible is felt (it rises, Key), and
  // the first token over empty fields puts the cursor in Email.
  const wasReady = useRef(canSubmit)
  useEffect(() => {
    if (canSubmit && !wasReady.current) haptic('tick')
    wasReady.current = canSubmit
  }, [canSubmit])
  const focusedOnToken = useRef(false)
  useEffect(() => {
    if (!captchaToken || focusedOnToken.current) return
    focusedOnToken.current = true
    if (mode === 'signin' && email === '' && password === '') emailRef.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the first token only
  }, [captchaToken])

  function switchTo(next: Mode) {
    setResent(false)
    setError(null)
    setMode(next)
  }

  async function sendResetLink(): Promise<boolean> {
    setLoading(true)
    setError(null)
    const { error: sendError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: RESET_REDIRECT,
      ...(captchaToken ? { captchaToken } : {}),
    })
    setLoading(false)
    // Single-use token: remount the widget for the next send either way.
    setCaptchaToken(null)
    setCaptchaNonce((n) => n + 1)
    if (sendError) fail(sendError)
    return !sendError
  }

  // An error in words (ONB-04): the field it's about goes brick and shakes,
  // with the penalty haptic.
  function fail(e: { message: string; code?: string }) {
    const words = authErrorWords(e)
    setError(words)
    haptic('penalty')
    if (words.field) shake.shake()
  }

  // The keyboard's Go submits when the key would.
  function submitIfReady() {
    if (canSubmit) void handleSubmit()
  }

  async function handleSubmit() {
    if (mode === 'forgot') {
      if (await sendResetLink()) setMode('sent')
      return
    }
    setLoading(true)
    setError(null)
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
      options: {
        ...(captchaToken ? { captchaToken } : {}),
      },
    })
    setLoading(false)
    if (signInError) {
      fail(signInError)
      setCaptchaToken(null)
      setCaptchaNonce((n) => n + 1)
      return
    }
    // Route through the brand splash (plays on every login), which then
    // forwards into the app. See app/(auth)/welcome.tsx (#500).
    router.replace('/(auth)/welcome')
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
          // From the top (ONB-07): the masthead, then the form in the thumb's reach.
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
        {mode === 'sent' ? (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
              <Title>Check your email.</Title>
              <HardShadow
                dx={3}
                dy={3}
                style={{ marginLeft: 8, marginBottom: 16, transform: [{ rotate: '-3deg' }] }}
              >
                <Text
                  importantForAccessibility="no"
                  accessibilityElementsHidden
                  maxFontSizeMultiplier={FONT_CAP}
                  style={[TYPE.hand, sentTag]}
                >
                  in the post
                </Text>
              </HardShadow>
            </View>
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 14, lineHeight: 20, marginBottom: 16 }]}>
              A link is on its way to <Text style={{ color: P.ink }}>{email.trim()}</Text>, if it has an account. It works once.
            </Text>
          </>
        ) : mode === 'forgot' ? (
          <>
            <Title>Reset your password.</Title>
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 14, lineHeight: 20, marginBottom: 16 }]}>
              Type the email you signed up with and we&apos;ll send a link to set a new one.
            </Text>
          </>
        ) : (
          <AuthTitle sub="Your rounds, strokes gained and practice plan.">Welcome back.</AuthTitle>
        )}
        {mode !== 'sent' && (
          <>
            <FieldLabel>Email</FieldLabel>
            <AuthInput
              ref={emailRef}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
              autoComplete="email"
              returnKeyType={mode === 'forgot' ? 'go' : 'next'}
              submitBehavior={mode === 'forgot' ? 'blurAndSubmit' : 'submit'}
              onSubmitEditing={() => (mode === 'forgot' ? submitIfReady() : passwordRef.current?.focus())}
              value={email}
              onChangeText={setEmail}
              marginBottom={mode === 'forgot' ? 14 : 12}
            />
          </>
        )}
        {mode === 'signin' && (
          <>
            <FieldLabel>Password</FieldLabel>
            <Animated.View style={error?.field === 'password' ? shake.style : undefined}>
            <PasswordInput
              ref={passwordRef}
              invalid={error?.field === 'password'}
              textContentType="password"
              autoComplete="current-password"
              returnKeyType="go"
              onSubmitEditing={submitIfReady}
              value={password}
              onChangeText={setPassword}
              marginBottom={6}
            />
            </Animated.View>
            <PressableTouch
              accessibilityRole="button"
              onPress={() => switchTo('forgot')}
              hitSlop={12}
              style={{ alignSelf: 'flex-end', marginBottom: 14 }}
            >
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13, textDecorationLine: 'underline' }]}>
                Forgot your password?
              </Text>
            </PressableTouch>
          </>
        )}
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
                if (msg.type === 'success') setCaptchaToken(msg.token)
                else setCaptchaToken(null)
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
            action={error.action === 'reset' && mode === 'signin' ? { label: 'Reset your password', onPress: () => switchTo('forgot') } : null}
          />
        )}
        {mode === 'sent' ? (
          <SentActions
            loading={loading}
            resent={resent}
            canSend={canSubmit && !resent}
            onResend={async () => setResent(await sendResetLink())}
            onBack={() => switchTo('signin')}
            onOtherEmail={() => switchTo('forgot')}
          />
        ) : (
          <Key
            tone="primary"
            accessibilityLabel={mode === 'forgot' ? 'Send the link' : 'Sign in'}
            onPress={handleSubmit}
            disabled={!canSubmit}
            faceStyle={{ minHeight: 48 }}
          >
            <KeyText tone="primary" bold size={15} disabled={!canSubmit}>
              {mode === 'forgot' ? (loading ? 'Sending…' : 'Send the link') : loading ? 'Signing in…' : 'Sign in'}
            </KeyText>
          </Key>
        )}
        {mode !== 'sent' && captchaEnabled && !captchaToken && !loading && (
          <CaptchaWait loaded={captchaLoaded} then={mode === 'forgot' ? 'send the link' : 'sign in'} />
        )}
        {mode === 'forgot' && (
          <TextLink onPress={() => switchTo('signin')} style={{ marginTop: 18 }}>
            Back to sign in
          </TextLink>
        )}
        {mode === 'signin' && (
        <>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 18 }}>
          <View style={{ flex: 1, height: 1, backgroundColor: P.line }} />
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 12, marginHorizontal: 10 }]}>
            Or
          </Text>
          <View style={{ flex: 1, height: 1, backgroundColor: P.line }} />
        </View>
        <OAuthButtons />
        <Link
          href="/(auth)/signup"
          maxFontSizeMultiplier={FONT_CAP}
          style={[TYPE.body, {
            color: P.forest,
            fontSize: 13,
            marginTop: 14,
            textAlign: 'center',
          }]}
        >
          No account? Sign up
        </Link>
        </>
        )}
      </PaperTile>
      </Entrance>
      </ScrollView>
    </KeyboardAvoidingView>
    </PaperSurface>
  )
}

// Web's .auth-sent-tag: a hand-lettered paper slip.
const sentTag = {
  color: P.ink,
  fontSize: 17,
  lineHeight: 19,
  paddingHorizontal: 8,
  paddingTop: 3,
  paddingBottom: 2,
  backgroundColor: P.raised,
  borderWidth: 1.5,
  borderColor: P.ink,
  borderRadius: R,
} as const

function Title({ children }: { children: React.ReactNode }) {
  return (
    <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 26, lineHeight: 32, marginBottom: 16 }]}>
      {children}
    </Text>
  )
}

function TextLink({ children, onPress, style }: { children: string; onPress: () => void; style?: { marginTop: number } }) {
  return (
    <PressableTouch accessibilityRole="button" onPress={onPress} hitSlop={12} style={style}>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.forest, fontSize: 14, textDecorationLine: 'underline' }]}>
        {children}
      </Text>
    </PressableTouch>
  )
}

/** The 'Check your email' keys, as on web's sent mode. */
function SentActions({ loading, resent, canSend, onResend, onBack, onOtherEmail }: {
  loading: boolean
  resent: boolean
  canSend: boolean
  onResend: () => void
  onBack: () => void
  onOtherEmail: () => void
}) {
  return (
    <>
      <Key accessibilityLabel="Send it again" onPress={onResend} disabled={!canSend} faceStyle={{ minHeight: 48 }}>
        <KeyText bold size={15} disabled={!canSend}>
          {loading ? 'Sending…' : resent ? 'Sent again' : 'Send it again'}
        </KeyText>
      </Key>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13, marginTop: 12 }]}>
        {resent ? 'Give it a minute, and check spam.' : 'Nothing after a minute? Check spam first.'}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, marginTop: 22 }}>
        <TextLink onPress={onBack}>Back to sign in</TextLink>
        <TextLink onPress={onOtherEmail}>Use a different email</TextLink>
      </View>
    </>
  )
}

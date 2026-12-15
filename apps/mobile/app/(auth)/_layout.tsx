import { Stack } from 'expo-router'
import { useReducedMotion } from 'react-native-reanimated'
import { P } from '../../components/paper/tokens'

// Sign in and sign up trade places sideways (ONB-18): sign up comes in from
// the right, sign in back from the left (a pop), 200 ms on iOS (Android's
// native-stack runs its own slide duration). Reduce motion: a crossfade.
// The splash (welcome) replaces sign in/up with the platform's push; reduce
// motion cuts to it instead.
export default function AuthLayout() {
  const reduceMotion = useReducedMotion()
  const swap = { animation: reduceMotion ? 'fade' : 'slide_from_right', animationDuration: 200 } as const
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: P.chrome } }}>
      <Stack.Screen name="login" options={swap} />
      <Stack.Screen name="signup" options={swap} />
      <Stack.Screen name="welcome" options={{ animation: reduceMotion ? 'none' : 'default' }} />
    </Stack>
  )
}

import AsyncStorage from '@react-native-async-storage/async-storage'
import { requireOptionalNativeModule } from 'expo'
import { Platform } from 'react-native'

// "Keep screen on" (#1121), a device-local preference like lib/sounds: the live
// round holds the screen awake and blacks it out when idle. On by default.
const KEY = 'oga.keep-screen-on-v1'

export async function getKeepScreenOn(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(KEY)) !== '0'
  } catch {
    return true
  }
}

export async function setKeepScreenOn(on: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    /* noop */
  }
}

// Real dimming under the blackout (#1122). expo-brightness is native and new in
// the 2.0.0 build: on an older binary (the 1.6.0 dev client) importing it throws,
// so it loads only when its native module is there, and every call is a no-op
// otherwise, which is the blackout as it was.
type BrightnessApi = typeof import('expo-brightness')
const Brightness: BrightnessApi | null = requireOptionalNativeModule('ExpoBrightness')
  ? (require('expo-brightness') as BrightnessApi)
  : null

// Low but not 0: Android reads a window brightness of 0 as "backlight off".
const DIM_LEVEL = 0.02
// iOS setBrightnessAsync sets the SYSTEM brightness (UIScreen.main.brightness),
// which outlives the app until the phone locks, so the player's level is kept
// on disk until it's put back: a crash while dimmed is undone on relaunch.
// Android only overrides this app's window (BRIGHTNESS_OVERRIDE), which dies
// with the Activity, so there's nothing to keep.
const DIMMED_FROM_KEY = 'oga.dimmed-from-v1'

// One at a time, in order: a restore must not run between a dim's read of the
// player's level and its write, or the dim would land after it and stick.
// Best effort: a failed call is dropped (the blackout itself still works), and
// the key is written only after the level was read, so it never holds junk.
let queue: Promise<void> = Promise.resolve()
function inOrder(job: () => Promise<void>): Promise<void> {
  queue = queue.then(job).catch(() => {})
  return queue
}

export function dimScreen(): Promise<void> {
  return inOrder(async () => {
    if (!Brightness) return
    if (Platform.OS === 'ios' && (await AsyncStorage.getItem(DIMMED_FROM_KEY)) == null) {
      await AsyncStorage.setItem(DIMMED_FROM_KEY, String(await Brightness.getBrightnessAsync()))
    }
    await Brightness.setBrightnessAsync(DIM_LEVEL)
  })
}

/** Puts the player's brightness back. Safe to call any time, even if never dimmed. */
export function restoreBrightness(): Promise<void> {
  return inOrder(async () => {
    if (!Brightness) return
    if (Platform.OS === 'android') return Brightness.restoreSystemBrightnessAsync()
    const from = await AsyncStorage.getItem(DIMMED_FROM_KEY)
    if (from == null) return
    const level = Number(from)
    if (Number.isFinite(level)) await Brightness.setBrightnessAsync(level)
    await AsyncStorage.removeItem(DIMMED_FROM_KEY)
  })
}

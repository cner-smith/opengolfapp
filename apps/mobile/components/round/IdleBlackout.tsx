import { useCallback, useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, AppState, Keyboard, Platform, StyleSheet, type GestureResponderEvent } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { requireOptionalNativeModule } from 'expo'
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { initialRaise, raiseToWake, RAISE_TO_WAKE } from '@oga/core'
import { dimScreen, getKeepScreenOn, restoreBrightness } from '../../lib/keepScreenOn'

// Live round keeps the screen on and blacks it out when idle (#1121).
const TAG = 'oga.live-round'
const IDLE_MS = 20_000
// A slow read of the aim shouldn't black out, nor should a tip cut out
// mid-sentence, so these wait longer, but not for ever (tips open on their own,
// in a pocket too).
const READING_IDLE_MS = 60_000
const FADE_IN_MS = 400

// Raise-to-wake (#1546) reads the accelerometer, from expo-sensors: native and
// new in the 2.0.0 build. On an older binary importing it throws, so it loads
// only when its native module is there; without it only a touch wakes.
type SensorsApi = typeof import('expo-sensors')
const Sensors: SensorsApi | null = requireOptionalNativeModule('ExponentAccelerometer')
  ? (require('expo-sensors') as SensorsApi)
  : null
// Android reports the up vector (flat face up z = +1 g); iOS passes Core Motion's
// raw acceleration, gravity pointing down (flat face up z = -1 g).
const UP_SIGN = Platform.OS === 'ios' ? -1 : 1

const noop = () => {}

/**
 * `paused`: a native Modal is up; the overlay can't cover one, so the player
 * reads it undisturbed. `draggingRef`: the ball is held on the map (a gesture
 * handler cancels the JS touch when it activates, so touches can't tell).
 */
export function useIdleBlackout({ paused, reading, draggingRef }: {
  paused: boolean
  reading: boolean
  draggingRef: { current: boolean }
}) {
  const [armed, setArmed] = useState(false)
  const [black, setBlack] = useState(false)
  const [screenReader, setScreenReader] = useState(false)
  const [windowFocused, setWindowFocused] = useState(true)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const start = useRef(noop)
  const stop = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }

  // On focus, not useKeepAwake's mount: this session stays mounted behind Home
  // after Leave (#1032), and a lock held there would keep the whole app awake.
  useFocusEffect(
    useCallback(() => {
      let live = true
      void getKeepScreenOn().then((on) => {
        if (!live || !on) return
        setArmed(true)
        activateKeepAwakeAsync(TAG).catch(noop)
      })
      return () => {
        live = false
        setArmed(false)
        setBlack(false)
        deactivateKeepAwake(TAG).catch(noop)
      }
    }, []),
  )

  // A screen reader walks the controls under the overlay, and the screen means
  // nothing to its user, so the screen stays on and never blacks out.
  useEffect(() => {
    let live = true
    void AccessibilityInfo.isScreenReaderEnabled().then((on) => {
      if (live) setScreenReader(on)
    })
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setScreenReader)
    return () => {
      live = false
      sub.remove()
    }
  }, [])

  // A native Alert takes the window's focus, and a tap on it never reaches the
  // touch props below, so the timer would black out under the open Alert and
  // eat the next tap after OK (#1887 check). Android only: iOS has no window
  // focus event (AppState blur/focus).
  useEffect(() => {
    const blur = AppState.addEventListener('blur', () => setWindowFocused(false))
    const focus = AppState.addEventListener('focus', () => setWindowFocused(true))
    return () => {
      blur.remove()
      focus.remove()
    }
  }, [])

  useEffect(() => {
    if (!armed || paused || screenReader || !windowFocused) {
      setBlack(false)
      return
    }
    start.current = () => {
      stop()
      timer.current = setTimeout(() => {
        if (draggingRef.current || Keyboard.isVisible()) start.current()
        else setBlack(true)
      }, reading ? READING_IDLE_MS : IDLE_MS)
    }
    start.current()
    const sub = AppState.addEventListener('change', (s) => {
      stop()
      // Leaving lifts it too, so the dimmed brightness is put back (iOS's
      // outlives the app); coming back to a black screen would look like a
      // dead phone.
      setBlack(false)
      if (s !== 'active') return
      start.current()
      // Android sets the flag on the Activity's window only when no tag is
      // held, so a recreated Activity lost it while our tag still reads active
      // (ExpoKeepAwakeManager.activate). Dropping the tag first re-adds it.
      deactivateKeepAwake(TAG).catch(noop).then(() => activateKeepAwakeAsync(TAG)).catch(noop)
    })
    return () => {
      start.current = noop
      stop()
      sub.remove()
    }
  }, [armed, paused, reading, screenReader, windowFocused])

  // The backlight drops with the blackout and comes back with it: lifting it any
  // way (touch, raise, Back, leaving the round, backgrounding, unmount) runs
  // the cleanup (#1122).
  useEffect(() => {
    if (!black) return
    void dimScreen()
    return () => {
      void restoreBrightness()
    }
  }, [black])

  const wake = useCallback(() => {
    setBlack(false)
    start.current()
  }, [])

  // Raise-to-wake (#1546): only while blacked out, at a low rate.
  useEffect(() => {
    if (!black || !Sensors) return
    const { Accelerometer } = Sensors
    let live = true
    let state = initialRaise
    let sub: { remove: () => void } | null = null
    void Accelerometer.isAvailableAsync().then((ok) => {
      if (!ok || !live) return
      Accelerometer.setUpdateInterval(RAISE_TO_WAKE.sampleIntervalMs)
      sub = Accelerometer.addListener(({ x, y, z }) => {
        state = raiseToWake(state, { x: x * UP_SIGN, y: y * UP_SIGN, z: z * UP_SIGN, t: Date.now() })
        if (state.wake && live) wake()
      })
    }).catch(noop)
    return () => {
      live = false
      sub?.remove()
    }
  }, [black, wake])

  return {
    black,
    wake,
    // A finger down holds the timer; the last finger up restarts it. A touch
    // lifts the blackout; the black overlay swallows that first tap.
    touchProps: {
      onTouchStartCapture: () => {
        stop()
        setBlack(false)
      },
      onTouchEnd: (e: GestureResponderEvent) => {
        if (e.nativeEvent.touches.length === 0) start.current()
      },
      onTouchCancel: () => start.current(),
    },
  }
}

type TouchProps = {
  onTouchStartCapture: () => void
  onTouchEnd: (e: GestureResponderEvent) => void
  onTouchCancel: () => void
}

// The map keys fade after a few idle seconds (#1468). Same plumbing as the
// blackout's touchProps: a finger down wakes them and holds the timer; the
// last finger up restarts it.
const KEYS_IDLE_MS = 4_000
export function useMapKeysIdle(): { awake: boolean; touchProps: TouchProps } {
  const [awake, setAwake] = useState(true)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stop = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  const arm = useCallback(() => {
    stop()
    timer.current = setTimeout(() => setAwake(false), KEYS_IDLE_MS)
  }, [])
  useEffect(() => {
    arm()
    return stop
  }, [arm])
  return {
    awake,
    touchProps: {
      onTouchStartCapture: () => {
        stop()
        setAwake(true)
      },
      onTouchEnd: (e) => {
        if (e.nativeEvent.touches.length === 0) arm()
      },
      onTouchCancel: arm,
    },
  }
}

export function bothTouchProps(a: TouchProps, b: TouchProps): TouchProps {
  return {
    onTouchStartCapture: () => {
      a.onTouchStartCapture()
      b.onTouchStartCapture()
    },
    onTouchEnd: (e) => {
      a.onTouchEnd(e)
      b.onTouchEnd(e)
    },
    onTouchCancel: () => {
      a.onTouchCancel()
      b.onTouchCancel()
    },
  }
}

// Plain black: on OLED those pixels are off, which is the point. Mounted last in
// the session root, over the review sheet, tips and menu. Once fully black it
// takes the waking tap, so a pocket press can't hit a control the player can't
// see (owner 2026-12-02: wake only); the session's touch capture lifts it.
// During the fade-in a tap still goes through to the control (#1452).
export function IdleBlackout() {
  const opacity = useSharedValue(0)
  const [solid, setSolid] = useState(false)
  useEffect(() => {
    opacity.value = withTiming(1, { duration: FADE_IN_MS })
    const t = setTimeout(() => setSolid(true), FADE_IN_MS)
    return () => clearTimeout(t)
  }, [])
  const faded = useAnimatedStyle(() => ({ opacity: opacity.value }))
  return (
    <Animated.View
      pointerEvents={solid ? 'auto' : 'none'}
      onStartShouldSetResponder={() => true}
      style={[StyleSheet.absoluteFill, { backgroundColor: '#000', zIndex: 200 }, faded]}
    />
  )
}

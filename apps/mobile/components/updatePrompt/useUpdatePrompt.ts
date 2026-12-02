// Home's update prompt shell: the remote flag, this phone's prompt state and
// the clock. The rules are core's updatePromptView.
import { useCallback, useEffect, useState } from 'react'
import { Platform } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  afterUpdateCardLater,
  afterUpdateLaunch,
  nextUpdateCard,
  parseUpdatePromptState,
  updateFlagOn,
  updatePromptView,
  type UpdatePromptState,
} from '@oga/core'
import { useMappedCourse } from './courseGreens'

/** `{ "update2": { "android": bool, "ios": bool } }`, flipped on the day the store has 2.0. */
const FLAG_URL = (__DEV__ && process.env.EXPO_PUBLIC_UPDATE_FLAG_URL) || 'https://oga.golf/app-update.json'
const STATE_KEY = 'oga.update-2.0'
/** The last flag read, so a phone with no signal still shows the prompt (and its no-photo launch). */
const FLAG_KEY = 'oga.update-2.0-flag'

async function readFlag(): Promise<boolean> {
  try {
    const res = await fetch(FLAG_URL, { headers: { 'Cache-Control': 'no-cache' } })
    const on = res.ok && updateFlagOn(await res.json().catch(() => null), Platform.OS)
    void AsyncStorage.setItem(FLAG_KEY, on ? '1' : '0').catch(() => undefined)
    return on
  } catch {
    // No signal: the last answer this phone had; never one means off.
    return (await AsyncStorage.getItem(FLAG_KEY).catch(() => null)) === '1'
  }
}

export function useUpdatePrompt(userId: string | undefined) {
  const [flag, setFlag] = useState(false)
  const [state, setState] = useState<UpdatePromptState | null>(null)
  useEffect(() => {
    let live = true
    Promise.all([readFlag(), AsyncStorage.getItem(STATE_KEY).catch(() => null)]).then(([on, raw]) => {
      if (!live) return
      setFlag(on)
      setState(parseUpdatePromptState(raw))
    })
    return () => {
      live = false
    }
  }, [])
  const wantCourse = flag && !!state?.launchSeen && nextUpdateCard(state) === 'course'
  const course = useMappedCourse(userId, wantCourse)
  const save = useCallback((next: UpdatePromptState) => {
    setState(next)
    void AsyncStorage.setItem(STATE_KEY, JSON.stringify(next)).catch(() => undefined)
  }, [])
  const view = state ? updatePromptView(flag, state, Date.now(), course === undefined ? null : course != null) : { launch: false, card: null }
  return {
    ...view,
    course,
    closeLaunch: () => state && save(afterUpdateLaunch(state, Date.now())),
    later: () => state && save(afterUpdateCardLater(state, Date.now())),
  }
}

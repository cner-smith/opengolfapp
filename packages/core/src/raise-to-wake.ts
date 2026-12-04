// Raise-to-wake for the live round's idle blackout (#1546): the screen comes back
// when the phone goes from flat or a pocket to held up to read, and still.
// The app feeds accelerometer samples only while blacked out.

/**
 * Every threshold in one place, to be tuned on a real phone (owner's Galaxy S23:
 * in a pocket and in a cart holder). Orientation values are components of the
 * unit "up" vector in the phone's frame (x right, y toward the top, z out of
 * the screen), Android's sign: flat face up reads z = +1, upright reads y = +1.
 */
export const RAISE_TO_WAKE = {
  /** Accelerometer interval while blacked out. Android 12+ caps apps at 200 ms anyway. */
  sampleIntervalMs: 200,
  /** Flat (cart seat, table): screen within ~25° of facing the sky. */
  flatMinZ: 0.9,
  /** Face down. */
  faceDownMaxZ: -0.5,
  /** In a pocket: on its end or side, screen within ~9° of vertical. */
  pocketMaxAbsZ: 0.15,
  /** Upside down (top pointing at the ground). */
  upsideDownMaxY: -0.5,
  /** Held to read: top at least 30° above level... */
  uprightMinY: 0.5,
  /** ...screen tilted back at least ~17° toward the face... */
  uprightMinZ: 0.3,
  /** ...and not turned on its side (within 30°). */
  uprightMaxAbsX: 0.5,
  /** Still: the measured acceleration is within this of 1 g. */
  stillMaxG: 0.08,
  /** Held up and still this long before the screen wakes. */
  holdMs: 400,
} as const

/** One accelerometer sample: the up vector in g (Android's sign) at `t` ms. */
export interface MotionSample {
  x: number
  y: number
  z: number
  t: number
}

export interface RaiseState {
  /** The phone was flat, face down, upside down or in a pocket since the blackout began. */
  sawAway: boolean
  /** Since when it has been held up and still, after being away. */
  uprightSince: number | null
  /** The last sample's time. */
  at: number | null
  wake: boolean
}

export const initialRaise: RaiseState = { sawAway: false, uprightSince: null, at: null, wake: false }

/** Start from `initialRaise` each time the screen blacks out; wake when `wake` turns true. */
export function raiseToWake(state: RaiseState, s: MotionSample): RaiseState {
  const c = RAISE_TO_WAKE
  const g = Math.hypot(s.x, s.y, s.z)
  if (g === 0 || !Number.isFinite(g)) return { ...state, at: s.t }
  const x = s.x / g
  const y = s.y / g
  const z = s.z / g
  const away = z >= c.flatMinZ || z <= c.faceDownMaxZ || Math.abs(z) <= c.pocketMaxAbsZ || y <= c.upsideDownMaxY
  if (away) return { sawAway: true, uprightSince: null, at: s.t, wake: false }
  const upright = y >= c.uprightMinY && z >= c.uprightMinZ && Math.abs(x) <= c.uprightMaxAbsX
  const still = Math.abs(g - 1) <= c.stillMaxG
  if (!state.sawAway || !upright || !still) return { ...state, uprightSince: null, at: s.t, wake: false }
  const since = state.uprightSince ?? s.t
  return { sawAway: true, uprightSince: since, at: s.t, wake: s.t - since >= c.holdMs }
}

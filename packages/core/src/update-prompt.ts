// The "update to 2.0" prompt in the 1.6 app (last OTA to runtime 1.6.0):
// a launch screen once, then a Home card that comes back every few days,
// all only while the store has 2.0 (a remote flag). Never blocking.

export type UpdateCardKind = 'course' | 'scorecard' | 'postcard' | 'sweep'

/** The cards' turn order; 'course' falls back to 'sweep' with no mapped course. */
export const UPDATE_CARD_ROTATION = ['course', 'scorecard', 'postcard'] as const
export const UPDATE_CARD_EVERY_DAYS = 3
const DAY_MS = 86_400_000

export interface UpdatePromptState {
  launchSeen: boolean
  /** When the player last put it off (Not now / Later), ms. */
  laterAt: number | null
  /** Cards put off so far: picks the next one in the rotation. */
  cardsLater: number
}

export const UPDATE_PROMPT_START: UpdatePromptState = { launchSeen: false, laterAt: null, cardsLater: 0 }

/**
 * Whether the store has 2.0 for this platform. The flag file is
 * `{ "update2": { "android": true, "ios": false } }`; anything else is off.
 */
export function updateFlagOn(json: unknown, platform: string): boolean {
  if (!json || typeof json !== 'object') return false
  const u = (json as Record<string, unknown>).update2
  if (!u || typeof u !== 'object') return false
  return (u as Record<string, unknown>)[platform] === true
}

/** Reads a stored state, falling back to the start for anything malformed. */
export function parseUpdatePromptState(raw: string | null): UpdatePromptState {
  if (!raw) return UPDATE_PROMPT_START
  try {
    const v = JSON.parse(raw) as Partial<UpdatePromptState>
    return {
      launchSeen: v.launchSeen === true,
      laterAt: typeof v.laterAt === 'number' ? v.laterAt : null,
      cardsLater: typeof v.cardsLater === 'number' && v.cardsLater >= 0 ? Math.floor(v.cardsLater) : 0,
    }
  } catch {
    return UPDATE_PROMPT_START
  }
}

/**
 * What Home shows. The launch screen comes first and once; after it, the card
 * waits `UPDATE_CARD_EVERY_DAYS` from the last put-off. `hasCourse` is null
 * while the player's mapped course is still being looked up: no card yet, so
 * C never swaps to the fallback in front of them.
 */
export function updatePromptView(
  flagOn: boolean,
  s: UpdatePromptState,
  now: number,
  hasCourse: boolean | null,
): { launch: boolean; card: UpdateCardKind | null } {
  if (!flagOn) return { launch: false, card: null }
  if (!s.launchSeen) return { launch: true, card: null }
  if (s.laterAt != null && now - s.laterAt < UPDATE_CARD_EVERY_DAYS * DAY_MS) return { launch: false, card: null }
  const kind = UPDATE_CARD_ROTATION[s.cardsLater % UPDATE_CARD_ROTATION.length]!
  if (kind !== 'course') return { launch: false, card: kind }
  if (hasCourse == null) return { launch: false, card: null }
  return { launch: false, card: hasCourse ? 'course' : 'sweep' }
}

/** The next card in turn, before the course is known: tells Home whether to look it up. */
export function nextUpdateCard(s: UpdatePromptState): (typeof UPDATE_CARD_ROTATION)[number] {
  return UPDATE_CARD_ROTATION[s.cardsLater % UPDATE_CARD_ROTATION.length]!
}

/** Leaving the launch screen any way: seen, and the card waits its few days. */
export function afterUpdateLaunch(s: UpdatePromptState, now: number): UpdatePromptState {
  return { ...s, launchSeen: true, laterAt: now }
}

/** Later on a card: it goes away for a few days and the next one comes back. */
export function afterUpdateCardLater(s: UpdatePromptState, now: number): UpdatePromptState {
  return { ...s, laterAt: now, cardsLater: s.cardsLater + 1 }
}

/** Course ids by rounds played there, most first; ties keep first-seen order. */
export function coursesByPlays(rounds: { course_id: string | null }[]): string[] {
  const n = new Map<string, number>()
  for (const r of rounds) if (r.course_id) n.set(r.course_id, (n.get(r.course_id) ?? 0) + 1)
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id)
}

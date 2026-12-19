import type { CoachStep } from '../help/CoachMarks'

// Coach-mark copy for the round screens (#900). Ids are the CoachTarget ids
// and, per step, the device-local "seen" flag — reword freely, but a new id
// shows the step again to everyone.

const hero: CoachStep = {
  id: 'live.hero',
  title: 'Distance to the pin',
  body: 'From your ball to the flag. Next to it: how many strokes a player at your handicap usually takes from here.',
}
const holes: CoachStep = {
  id: 'live.holes',
  title: 'Holes',
  body: '‹ and › move between holes. ⋮ ends or deletes the round. ← goes home — the round waits for you.',
}
const card: CoachStep = { id: 'live.card', title: 'Scorecard', body: 'Your card so far. Tap a hole on it to jump there.' }
const pattern: CoachStep = {
  id: 'live.pattern',
  title: 'Pattern',
  body: 'Shows where your shots with the chosen club usually finish, around your aim — the ring holds about two in three.',
}
const green: CoachStep = {
  id: 'live.green',
  title: 'Green',
  body: "The green turned to your line, with today's pin. Tap it for slope and height, and drag the flag to move the pin. If the outline looks off, tap Look off? Fix it.",
}
const wheel: CoachStep = {
  id: 'live.wheel',
  title: 'Pattern club',
  body: 'The club the pattern is drawn for, and your typical distance with it. Auto picks one for this distance; tap to choose another for this shot.',
}
const recenter: CoachStep = {
  id: 'live.recenter',
  title: 'Ball on GPS',
  body: 'Moves the ball back to where your phone is and zooms in on you. Drag the ball on the map to fine-tune it.',
}

const place: CoachStep = {
  id: 'live.row.place',
  title: 'Mark your ball',
  body: 'Stand at your ball and tap Mark my ball. Not there yet? Tap or hold the map where your ball is to put it there, then Mark my ball. After your first shot, On the green switches to putting and Finish hole opens the hole review.',
}

// "?" shows every tip for the state; the first-time tour is shorter (LIV-14).
export const LIVE_PLACE_STEPS: CoachStep[] = [hero, holes, card, place, recenter, green, pattern, wheel]

// The first tee is the moment a player can read least: three tips there. The
// rest come once each when they're needed: pattern and wheel on the first aim
// (LIVE_AIM_STEPS), putting on the first green (LIVE_PUTT_STEPS), and the
// green key the first time the ball is near a green.
export const LIVE_PLACE_TOUR: CoachStep[] = [hero, place, card]
export const LIVE_PLACE_TOUR_NEAR_GREEN: CoachStep[] = [hero, place, card, green]
// Yards from ball to pin that count as near the green for that tip.
export const NEAR_GREEN_YARDS = 100

export const LIVE_AIM_STEPS: CoachStep[] = [
  {
    id: 'live.row.aim',
    title: 'Aim, then hit',
    body: 'Drag the ring to where you are aiming, then Confirm aim. No ring yet? Long-press the map there. Skip aim if you don’t want to track it.',
  },
  {
    id: 'live.ruler',
    title: 'Aim guide',
    body: 'Off the tee on a par 4 or 5 it draws the width you land in; on a par 3 tee shot and on approaches, a circle round your aim. Tap it to change the size, or hold and drag.',
  },
  wheel,
  pattern,
  hero,
]

export const LIVE_PUTT_STEPS: CoachStep[] = [
  {
    id: 'live.row.putt',
    title: 'Putting',
    body: 'Made it holes out and opens the hole review. Missed marks the next putt from where it stopped. Not on the green goes back to a normal shot. Tapped Made it by mistake? Switch it off in the review to keep putting.',
  },
  hero,
  card,
]

const pastTabs: CoachStep = {
  id: 'past.tabs',
  title: 'Card or map',
  body: 'The scorecard, or each hole on the map with every shot where you hit it.',
}

export const PAST_STEPS: CoachStep[] = [
  pastTabs,
  {
    id: 'past.hole',
    title: 'This hole',
    body: 'Distance to the pin from the selected shot, and your score — circles under par, squares over.',
  },
  {
    id: 'past.modes',
    title: 'What a tap moves',
    body: 'Pick what a tap on the map moves: the shot, where you aimed it, or the flag. With a green map, move the flag in the green view.',
  },
  {
    id: 'past.green',
    title: 'Green',
    body: 'The green with the pin. Tap it for slope and height, or drag the flag to move the pin. If the outline looks off, tap Look off? Fix it.',
  },
  {
    id: 'past.footer',
    title: 'Shots',
    body: 'Add or remove shots, step through them, and edit a shot’s club, lie and result.',
  },
]

// The Scorecard tab's own tips: the "?" there showed nothing, since the map
// tips only exist on the Map tab.
export const PAST_CARD_STEPS: CoachStep[] = [
  pastTabs,
  {
    id: 'past.totals',
    title: 'Score and strokes gained',
    body: 'Your score against par, and strokes gained against golfers of your handicap — then where they came from: off the tee, approach, around the green, putting.',
  },
  {
    id: 'past.fix',
    title: 'Greens to fix',
    body: 'Greens you said looked off during the round. Redraw one here in about 30 seconds.',
  },
  {
    id: 'past.card',
    title: 'Your card',
    body: 'Circles are under par, squares over — two squares for a double. Ticks are fairways and greens hit. Shots › opens a hole to edit its shots.',
  },
]

export const PLAYED_HOLE_STEPS: CoachStep[] = [
  {
    id: 'live.played',
    title: 'Fix a played hole',
    body: 'Drag a shot’s start on the map to move it. ‹ and › pick the shot; Add puts a new one after it; Delete removes it.',
  },
  // The hero reads "pick a shot" here until one is picked.
  {
    id: hero.id,
    title: 'The picked shot',
    body: 'Pick a shot with ‹ and › to see its distance to the pin, and how many strokes a player at your handicap usually takes from there.',
  },
  card,
]

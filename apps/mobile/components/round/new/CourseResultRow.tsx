import { useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { courseDistanceYards, courseResultLine, MAY_BE_CLOSED, nearestCourses } from '@oga/core'
import { coursesAround } from '@oga/supabase'
import type { Database } from '@oga/supabase'
import { supabase } from '../../../lib/supabase'
import { TYPE } from '../../../lib/typography'
import { useUnits } from '../../../hooks/useUnits'
import { Key, KeyText } from '../../paper/Paper'
import { SectionHead } from '../../paper/Section'
import { FONT_CAP, P } from '../../paper/tokens'
import { Entrance } from '../../ui/Entrance'

type CourseRow = Database['public']['Tables']['courses']['Row']
type Pos = { lat: number; lng: number }

// Live, the closest course under a mile gets the one-tap 'Play here'. A past
// round is logged from anywhere, so it doesn't.
const PLAY_HERE_YARDS = 1760

// A course search result (#1656): the name, then a second line that always
// tells same-named courses apart (distance, place, mapped holes). A held row
// fills surface-2.
export function CourseResultRow({
  course,
  near,
  first,
  disabled,
  onPress,
}: {
  course: CourseRow
  near: Pos | null
  first: boolean
  disabled: boolean
  onPress: () => void
}) {
  const { unit } = useUnits()
  const [held, setHeld] = useState(false)
  const { distance, detail } = courseResultLine(course, near, unit)
  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => setHeld(true)}
      onPressOut={() => setHeld(false)}
      disabled={disabled}
      style={{
        borderTopWidth: first ? 0 : 1,
        borderColor: P.line,
        paddingVertical: 14,
        paddingHorizontal: 6,
        marginHorizontal: -6,
        backgroundColor: held ? P.well : 'transparent',
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...TYPE.bodyBold, color: P.ink, fontSize: 15 }}>
        {course.name}
      </Text>
      <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...TYPE.body, color: P.inkDim, fontSize: 12, marginTop: 2 }}>
        {distance ? (
          <Text style={{ ...TYPE.serifUpright, color: P.ink, fontSize: 13 }}>{distance} · </Text>
        ) : null}
        {detail}
      </Text>
      {course.closed_reason ? (
        <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...TYPE.body, color: P.warn, fontSize: 12, marginTop: 2 }}>
          {MAY_BE_CLOSED}
        </Text>
      ) : null}
    </Pressable>
  )
}

// The empty search box (#1665): up to 3 courses near the phone, the closest
// under a mile with 'Play here →'. Without a position, one line saying how to
// get them, or, with location allowed, that the first fix is on its way (#1807).
export function NearYou({
  near,
  locating,
  disabled,
  onPick,
  live,
}: {
  near: Pos | null
  locating: boolean
  disabled: boolean
  onPick: (c: CourseRow) => void
  live: boolean
}) {
  const [rows, setRows] = useState<CourseRow[]>([])
  const [noFix, setNoFix] = useState(false)
  const hasPos = near != null
  useEffect(() => {
    setNoFix(false)
    if (!locating || hasPos) return
    const t = setTimeout(() => setNoFix(true), 15_000)
    return () => clearTimeout(t)
  }, [locating, hasPos])
  const nearKey = near ? `${near.lat.toFixed(2)},${near.lng.toFixed(2)}` : null
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setRows([])
    setFailed(false)
    if (!near) return
    const ctrl = new AbortController()
    coursesAround(supabase, near, ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) setRows(nearestCourses(data as unknown as CourseRow[], near, 3))
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true)
      })
    return () => ctrl.abort()
    // `near` is read through nearKey: only a ~1 km move refetches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nearKey])

  if (!near) {
    return (
      <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...TYPE.body, color: P.inkDim, fontSize: 13, paddingVertical: 6 }}>
        {!locating
          ? 'Type a course name, or allow location to see courses near you.'
          : noFix
            ? 'No location fix yet. Type a course name instead.'
            : 'Finding courses near you…'}
      </Text>
    )
  }
  if (failed) {
    return (
      <Text maxFontSizeMultiplier={FONT_CAP} style={{ ...TYPE.body, color: P.inkDim, fontSize: 13, paddingVertical: 6 }}>
        Couldn’t load courses near you. Type a course name instead.
      </Text>
    )
  }
  if (rows.length === 0) return null
  const closest = rows[0]!
  const playHere = live && (courseDistanceYards(closest, near) ?? Infinity) < PLAY_HERE_YARDS
  return (
    <View style={{ marginBottom: 14 }}>
      <SectionHead title="Near you" />
      {rows.map((c, i) => (
        <Entrance key={c.id} index={i}>
          <CourseResultRow course={c} near={near} first={i === 0} disabled={disabled} onPress={() => onPick(c)} />
          {i === 0 && playHere ? (
            <Key
              accessibilityLabel={`Play here, ${c.name}`}
              tone="primary"
              disabled={disabled}
              onPress={() => onPick(c)}
              style={{ marginBottom: 10 }}
              faceStyle={{ minHeight: 48 }}
            >
              <KeyText tone="primary" bold size={15}>
                Play here →
              </KeyText>
            </Key>
          ) : null}
        </Entrance>
      ))}
    </View>
  )
}

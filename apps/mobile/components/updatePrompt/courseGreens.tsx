// The player's most-played course that has green maps, each hole's outline
// from green_maps. Prod green_maps is empty until the 2.0 data load; the flag
// that shows any of this goes on after it.
import { useEffect, useState } from 'react'
import Svg, { Path } from 'react-native-svg'
import { coursesByPlays, decodeOutline, type GeoPoint } from '@oga/core'
import { getGreenOutlines } from '@oga/supabase'
import { supabase } from '../../lib/supabase'
import { P } from '../paper/tokens'
import { fitGreen, screenFrame } from '../round/green/GreenDrawing'

export interface MappedHole {
  number: number
  ring: GeoPoint[]
  slope: boolean
}
export interface MappedCourse {
  name: string
  holes: MappedHole[]
  /** Holes on the course (some may have no green map). */
  holeCount: number
}

/** Courses looked at, most-played first, before giving up. */
const MAX_COURSES = 5
/** With no answer by then (no signal), the card falls back rather than wait out the 15 s request timeout. */
const LOOKUP_WAIT_MS = 5000

async function findMappedCourse(userId: string): Promise<MappedCourse | null> {
  const { data: rounds, error } = await supabase.from('rounds').select('course_id').eq('user_id', userId).limit(500)
  if (error) throw error
  for (const id of coursesByPlays(rounds ?? []).slice(0, MAX_COURSES)) {
    const { data: holes, error: hErr } = await supabase.from('holes').select('id, number').eq('course_id', id)
    if (hErr) throw hErr
    if (!holes?.length) continue
    const { data: maps, error: mErr } = await getGreenOutlines(supabase, holes.map((h) => h.id))
    if (mErr) throw mErr
    if (!maps?.length) continue
    const numberOf = new Map(holes.map((h) => [h.id, h.number as number]))
    const mapped = maps.flatMap((m) => {
      const ring = decodeOutline(m.outline)
      return ring ? [{ number: numberOf.get(m.hole_id) ?? 0, ring, slope: m.grid_source != null }] : []
    })
    if (!mapped.length) continue
    const { data: course } = await supabase.from('courses').select('name').eq('id', id).maybeSingle()
    return { name: course?.name ?? '', holes: mapped.sort((a, b) => a.number - b.number), holeCount: holes.length }
  }
  return null
}

/** undefined while looking; null with none (or no signal: the card falls back). */
export function useMappedCourse(userId: string | undefined, wanted: boolean): MappedCourse | null | undefined {
  const [course, setCourse] = useState<MappedCourse | null | undefined>(undefined)
  useEffect(() => {
    if (!userId || !wanted) return
    let live = true
    const gaveUp = new Promise<null>((resolve) => setTimeout(() => resolve(null), LOOKUP_WAIT_MS))
    Promise.race([findMappedCourse(userId), gaveUp]).then(
      (c) => live && setCourse(c),
      () => live && setCourse(null),
    )
    return () => {
      live = false
    }
  }, [userId, wanted])
  return course
}

const pathOf = (pts: [number, number][]) => `M${pts.map(([x, y]) => `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`).join(' L')} Z`

/** One green, north up, in a size×size box. */
export function GreenThumb({ hole, size, fit = 0.7, stroke = 1 }: { hole: MappedHole; size: number; fit?: number; stroke?: number }) {
  const frame = screenFrame(hole.ring, 0)
  const { s, vx, vy } = fitGreen(frame, size, size, fit)
  const px = (p: [number, number]): [number, number] => [(p[0] - vx) * s, (p[1] - vy) * s]
  return (
    <Svg width={size} height={size}>
      <Path d={pathOf(frame.ring.map(px))} fill="#E3E8D6" stroke={P.ink} strokeWidth={stroke} strokeLinejoin="round" />
    </Svg>
  )
}

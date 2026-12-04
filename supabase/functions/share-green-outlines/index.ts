// Shares players' green outlines (#1505). Hourly cron (POST {} with a service-role
// bearer, like round-summary-email): reads every player's drawing, picks each
// green's shared outline with core's rule (green/share.ts, vendored to
// _shared/core by scripts/vendor-green-share.mjs) and rewrites
// shared_green_outlines (0070). Every run recomputes everything and writes what changed.
// ponytail: full recompute each hour; fine for thousands of drawings, page by hole
// if it ever grows past that.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { decodeGreenGrid } from '../_shared/core/green/codec.ts'
import { clipGreenGrid } from '../_shared/core/green/frame.ts'
import { decodePolyline, encodePolyline } from '../_shared/core/green/polyline.ts'
import { sharedGreenOutline, soloOutlineOk } from '../_shared/core/green/share.ts'
import { greenPlaneTilt } from '../_shared/core/green/slope.ts'

type GeoPoint = { lat: number; lng: number }
const PAGE = 1000
const CHUNK = 200

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

// As round-summary-email: the gateway verified the JWT; only a service_role caller may run this.
function isServiceRole(req: Request): boolean {
  const payload = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').split('.')[1]
  if (!payload) return false
  try {
    const b64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))).role === 'service_role'
  } catch {
    return false
  }
}

/** PostgREST returns a bytea as "\x" + hex digits. */
function byteaBytes(s: string): Uint8Array {
  const hex = s.slice(2)
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16)
  return out
}

const chunks = <T>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK))

Deno.serve(async (req) => {
  if (!isServiceRole(req)) return json({ error: 'unauthorized' }, 401)
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  // Every drawing, by green.
  const byHole = new Map<string, { ring: GeoPoint[]; at: number }[]>()
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('player_green_outlines')
      .select('hole_id, outline, updated_at')
      .order('hole_id')
      .order('user_id')
      .range(from, from + PAGE - 1)
    if (error) return json({ error: error.message }, 500)
    for (const r of data) {
      let ring: GeoPoint[]
      try {
        ring = decodePolyline(r.outline)
      } catch {
        continue // one corrupt row never stops the run
      }
      const list = byHole.get(r.hole_id) ?? []
      list.push({ ring, at: Date.parse(r.updated_at) })
      byHole.set(r.hole_id, list)
    }
    if (data.length < PAGE) break
  }

  const ids = [...byHole.keys()]
  const pins = new Map<string, GeoPoint>()
  const grids = new Map<string, { grid: string; lng0: number; lat0: number }>()
  for (const part of chunks(ids)) {
    const [holes, maps] = await Promise.all([
      db.from('holes').select('id, pin_lat, pin_lng').in('id', part),
      db.from('green_maps').select('hole_id, grid, grid_lng0, grid_lat0').in('hole_id', part).not('grid', 'is', null),
    ])
    if (holes.error || maps.error) return json({ error: (holes.error ?? maps.error)!.message }, 500)
    for (const h of holes.data) if (h.pin_lat != null && h.pin_lng != null) pins.set(h.id, { lat: h.pin_lat, lng: h.pin_lng })
    for (const m of maps.data) if (m.grid && m.grid_lng0 != null && m.grid_lat0 != null) grids.set(m.hole_id, { grid: m.grid, lng0: m.grid_lng0, lat0: m.grid_lat0 })
  }

  const tiltOf = (holeId: string, ring: GeoPoint[]): number | null => {
    const g = grids.get(holeId)
    if (!g) return null
    try {
      return greenPlaneTilt(clipGreenGrid(decodeGreenGrid(byteaBytes(g.grid)), g.lng0, g.lat0, ring))?.tiltPct ?? null
    } catch {
      return null
    }
  }

  const rows: { hole_id: string; outline: string; players: number; updated_at: string }[] = []
  const now = new Date().toISOString()
  for (const [holeId, drawings] of byHole) {
    const pin = pins.get(holeId) ?? null
    const s = sharedGreenOutline(drawings, (ring) => soloOutlineOk(ring, pin, tiltOf(holeId, ring)), pin)
    if (s) rows.push({ hole_id: holeId, outline: encodePolyline(s.ring), players: s.players, updated_at: now })
  }

  // Only changed greens are written, so updated_at says when a share was made or
  // changed (the Monday email, #1506, reads it).
  const old: { hole_id: string; outline: string; players: number }[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('shared_green_outlines').select('hole_id, outline, players').order('hole_id').range(from, from + PAGE - 1)
    if (error) return json({ error: error.message }, 500)
    old.push(...data)
    if (data.length < PAGE) break
  }
  const was = new Map(old.map((r) => [r.hole_id, `${r.players}|${r.outline}`]))
  const changed = rows.filter((r) => was.get(r.hole_id) !== `${r.players}|${r.outline}`)
  for (const part of chunks(changed)) {
    const { error } = await db.from('shared_green_outlines').upsert(part, { onConflict: 'hole_id' })
    if (error) return json({ error: error.message }, 500)
  }
  // Greens that no longer qualify (a drawing deleted or redrawn away) lose their shared outline.
  const keep = new Set(rows.map((r) => r.hole_id))
  const gone = old.map((r) => r.hole_id).filter((id) => !keep.has(id))
  for (const part of chunks(gone)) {
    const { error } = await db.from('shared_green_outlines').delete().in('hole_id', part)
    if (error) return json({ error: error.message }, 500)
  }
  return json({ greens: byHole.size, shared: rows.length, changed: changed.length, removed: gone.length })
})

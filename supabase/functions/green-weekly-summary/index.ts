// The owner's Monday email about green maps (#1506): the week's reports (#1415),
// drawings (#1504), shares (#1505) and anything unusual. Read-only; nothing to
// act on. Weekly cron (POST {} with a service-role bearer, like
// round-summary-email). Text is core's greenWeekSummary (vendored to _shared/core).
// Goes to OWNER_EMAIL, else support@oga.golf (which forwards to the owner).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { Resend } from 'npm:resend@4'
import { greenWeekSummary, type WeekGreen } from '../_shared/core/green/week-summary.ts'

const FROM = Deno.env.get('EMAIL_FROM') ?? 'onboarding@resend.dev'
const TO = Deno.env.get('OWNER_EMAIL') ?? 'support@oga.golf'
const REPORT_HIDE_REASON = 'two players report the slopes are wrong' // 0071's trigger
const WEEK_MS = 7 * 24 * 3_600_000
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

const chunks = <T>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, (i + 1) * CHUNK))

Deno.serve(async (req) => {
  if (!isServiceRole(req)) return json({ error: 'unauthorized' }, 401)
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const since = new Date(Date.now() - WEEK_MS)
  const sinceIso = since.toISOString()
  const weekOf = since.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'America/Chicago' })

  // ponytail: one unpaged read per table; a week of player activity is far under 1,000 rows. Page if it ever isn't.
  const [reports, drawings, shared, flagged] = await Promise.all([
    db.from('green_reports').select('hole_id, user_id, reason').gte('created_at', sinceIso),
    db.from('player_green_outlines').select('hole_id, user_id').gte('updated_at', sinceIso),
    db.from('shared_green_outlines').select('hole_id, players').gte('updated_at', sinceIso),
    db.from('green_maps').select('hole_id', { count: 'exact', head: true }).eq('grid_flagged', true),
  ])
  const err = reports.error ?? drawings.error ?? shared.error ?? flagged.error
  if (err) return json({ error: err.message ?? 'read failed' }, 500)

  const reportedIds = [...new Set(reports.data.map((r) => r.hole_id))]
  const hidden = new Set<string>()
  for (const part of chunks(reportedIds)) {
    const { data, error } = await db.from('green_maps').select('hole_id').in('hole_id', part).eq('grid_flag_reason', REPORT_HIDE_REASON)
    if (error) return json({ error: error.message }, 500)
    for (const r of data) hidden.add(r.hole_id)
  }

  const ids = [...new Set([...reportedIds, ...drawings.data.map((d) => d.hole_id), ...shared.data.map((s) => s.hole_id)])]
  const greens = new Map<string, WeekGreen>()
  for (const part of chunks(ids)) {
    const { data, error } = await db.from('holes').select('id, number, courses(name)').in('id', part)
    if (error) return json({ error: error.message }, 500)
    for (const h of data as unknown as { id: string; number: number; courses: { name: string | null } | null }[])
      greens.set(h.id, { course: h.courses?.name ?? 'Unnamed course', hole: h.number })
  }
  const g = (id: string): WeekGreen => greens.get(id) ?? { course: 'Unknown course', hole: 0 }

  const { subject, text } = greenWeekSummary({
    weekOf,
    reports: reports.data.map((r) => ({ green: g(r.hole_id), userId: r.user_id, reason: r.reason === 'rebuilt' ? 'rebuilt' : 'slopes' })),
    hiddenByReports: [...hidden].map(g),
    drawings: drawings.data.map((d) => ({ green: g(d.hole_id), userId: d.user_id })),
    shared: shared.data.map((s) => ({ green: g(s.hole_id), players: s.players })),
    outlineOnlyTotal: flagged.count ?? 0,
  })

  const { error: sendErr } = await new Resend(Deno.env.get('RESEND_API_KEY')!).emails.send({ from: `OGA Greens <${FROM}>`, to: [TO], subject, text })
  if (sendErr) return json({ error: sendErr.message }, 502)
  return json({ sent: subject })
})

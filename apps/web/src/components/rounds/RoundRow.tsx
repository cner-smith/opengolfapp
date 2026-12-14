import { Link } from 'react-router-dom'
import { formatPlayedDate, formatSG, partialRoundScore } from '@oga/core'
import { idSeed, PencilOval } from '../../pages/rounds/components/PencilMarks'

export interface RoundRowData {
  id: string
  played_at: string
  total_score: number | null
  sg_total: number | null
  tee_color?: string | null
  completed_at?: string | null
  hole_count?: number | null
  courses?: { name: string | null } | null
  hole_scores?: { score: number | null; holes?: { number: number } | null }[] | null
}

// "No value" is one glyph everywhere in a round row: a 14 px ink-mute dash.
const NO_VALUE = (
  <span className="font-serif text-caddie-ink-mute text-right" style={{ fontSize: 14, minWidth: 14 }}>
    —
  </span>
)

// Tee names are stored as typed ("black", "Blue"); read them in sentence case.
function teeLabel(tee: string): string {
  return `${tee.charAt(0).toUpperCase()}${tee.slice(1)} tees`
}

// One round in a list (#1740): the Dashboard's Recent rounds and the Rounds
// page print it the same way, as the app does. Course in Fraunces italic over
// "date · tee", score upright, SG italic in its colour. A round short of whole
// shows the strokes so far with "thru N" (#1731), never a total. The best
// whole round of the last `bestOf` gets a pencil ring and says so (#1723).
export function RoundRow({ round: r, bestOf }: { round: RoundRowData; bestOf?: number }) {
  const partial = partialRoundScore(r)
  const figure = partial ? partial.strokes : (r.total_score ?? 0)
  const sgColor = r.sg_total == null ? undefined : r.sg_total > 0 ? '#1F3D2C' : r.sg_total < 0 ? '#A33A2A' : '#5C6356'
  return (
    <Link
      to={`/rounds/${r.id}`}
      className="round-row flex min-w-0 flex-1 items-center justify-between"
      style={{ padding: '14px 8px', gap: 12 }}
    >
      <div className="min-w-0 flex-1">
        <div className="font-serif text-caddie-ink" style={{ fontSize: 18, fontStyle: 'italic', fontWeight: 500, lineHeight: 1.25 }}>
          {r.courses?.name ?? 'Round'}
        </div>
        <div className="text-caddie-ink-dim truncate" style={{ fontSize: 13, marginTop: 3 }}>
          {formatPlayedDate(r.played_at)}
          {r.tee_color ? ` · ${teeLabel(r.tee_color)}` : ''}
          {partial && <span className={partial.ended ? undefined : 'text-caddie-warn'}>{` · ${partial.note}`}</span>}
        </div>
        {bestOf != null && (
          <div className="text-caddie-ink-dim" style={{ fontSize: 12, fontStyle: 'italic', marginTop: 2 }}>
            Your best of the last {bestOf}
          </div>
        )}
      </div>
      <div className="round-row-score flex shrink-0 items-baseline" style={{ gap: 14 }}>
        {figure > 0 ? (
          <span className="relative flex flex-col items-end">
            {bestOf != null && <PencilOval seed={idSeed(r.id)} />}
            <span
              className={`font-serif tabular ${partial ? 'text-caddie-ink-dim' : 'text-caddie-ink'}`}
              style={{ fontSize: 24, fontWeight: 500, lineHeight: 1 }}
            >
              {figure}
            </span>
            {partial && (
              <span className="text-caddie-ink-dim" style={{ fontSize: 12, marginTop: 3 }}>
                thru {partial.thru}
              </span>
            )}
          </span>
        ) : (
          NO_VALUE
        )}
        {/* A partial round's SG column stays empty unless it has one. */}
        {r.sg_total != null ? (
          <span className="font-serif tabular text-right" style={{ fontSize: 15, fontStyle: 'italic', fontWeight: 500, minWidth: 44, color: sgColor }}>
            {formatSG(r.sg_total)}
          </span>
        ) : (
          <span className="text-right" style={{ minWidth: 44 }}>
            {partial ? null : NO_VALUE}
          </span>
        )}
      </div>
    </Link>
  )
}

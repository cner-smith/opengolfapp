import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Rocker } from '../../components/ui/Rocker'
import { HelpButton } from '../../components/help/HelpButton'
import { StatsPanel } from '../stats/StatsPanel'
import { PatternsPanel } from '../patterns/PatternsPanel'
import './insights.css'

// Stats and Shot patterns behind one page (#1535): one "Insights" header with
// a Scoring | Patterns switch; each side keeps its own controls. The side is
// in the URL (?view=scoring|patterns, where /stats and /patterns redirect);
// with none, the side this browser last showed, else Scoring.
type InsightsView = 'scoring' | 'patterns'
const VIEW_KEY = 'oga.insights-view'
const N_OPTIONS: readonly number[] = [5, 10, 20]

function asView(v: unknown): InsightsView | null {
  return v === 'scoring' || v === 'patterns' ? v : null
}

function rememberedView(): InsightsView {
  try {
    return asView(localStorage.getItem(VIEW_KEY)) ?? 'scoring'
  } catch {
    return 'scoring'
  }
}

export function InsightsPage() {
  const [params, setParams] = useSearchParams()
  const view = asView(params.get('view')) ?? rememberedView()
  const [n, setN] = useState<number>(10)
  // A side mounts the first time it's shown, then stays (keeps its club,
  // filters and window) so switching back is instant.
  const [seen, setSeen] = useState<Record<InsightsView, boolean>>(() => ({
    scoring: view === 'scoring',
    patterns: view === 'patterns',
  }))
  // Only a switch animates; the side the page opens on just appears.
  const [switched, setSwitched] = useState(false)

  useEffect(() => {
    setSeen((s) => (s[view] ? s : { ...s, [view]: true }))
    try {
      localStorage.setItem(VIEW_KEY, view)
    } catch {
      /* the remembered side is a convenience */
    }
  }, [view])

  const pick = (v: InsightsView) => {
    setSwitched(true)
    setParams(
      (p) => {
        p.set('view', v)
        return p
      },
      { replace: true },
    )
  }

  const scoring = view === 'scoring'
  const roundsWindow = (
    <Rocker
      value={n}
      options={N_OPTIONS.map((v) => ({ value: v, label: `Last ${v}` }))}
      onChange={setN}
      label="Rounds to include"
    />
  )
  return (
    <div>
      <div
        className="flex flex-col sm:flex-row sm:items-end sm:justify-between"
        style={{ gap: 16, marginBottom: 18 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h1 className="font-serif text-caddie-ink" style={{ fontSize: 34, fontWeight: 500, lineHeight: 1.1 }}>
            Insights
          </h1>
          <div className="insights-side-control" data-shown={scoring}>
            <HelpButton topicId="stats" />
          </div>
        </div>
        {/* Kept in place (hidden) on Patterns so the switch below doesn't
            jump when the side changes. On a phone it would stack between the
            title and the switch, so there it moves under the switch, into
            the Scoring side. */}
        <div className="insights-side-control hidden sm:block sm:w-[240px]" data-shown={scoring}>
          {roundsWindow}
        </div>
      </div>

      <Rocker
        tabs
        label="Insights view"
        value={view}
        options={[
          { value: 'scoring', label: 'Scoring' },
          { value: 'patterns', label: 'Patterns' },
        ]}
        onChange={pick}
        className="insights-switch"
      />

      <div style={{ marginTop: 26 }}>
        {seen.scoring && (
          <div role="tabpanel" aria-label="Scoring" hidden={!scoring} className="insights-pane" data-from="left" data-animate={switched}>
            <div className="sm:hidden" style={{ marginBottom: 18 }}>
              {roundsWindow}
            </div>
            <StatsPanel n={n} />
          </div>
        )}
        {seen.patterns && (
          <div role="tabpanel" aria-label="Patterns" hidden={scoring} className="insights-pane" data-from="right" data-animate={switched}>
            <PatternsPanel />
          </div>
        )}
      </div>
    </div>
  )
}

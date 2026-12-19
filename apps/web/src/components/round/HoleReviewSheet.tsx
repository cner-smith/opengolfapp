import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { STIMP_DEFAULT, THIS_GREEN_CAPTION, THIS_GREEN_LABEL, marksDuration, marksFor, marksPath } from '@oga/core'
import {
  applyReviewRowEdit,
  reviewScoreMessage,
  buildInitialRows,
  clubTypicalDistance,
  combinedBreakDirection,
  formatToPar,
  haversineYards,
  holeReviewHeadline,
  REVIEW_SCORE_CHECK_MESSAGE,
  horizontalBreakFromAim,
  reviewNamedScore,
  reviewRowsAfterEdit,
  reviewScoreUnchecked,
  reviewedShotStroke,
  reviewedShotYards,
  reviewedPuttLengthFt,
  scoreBelowShots,
  seedReviewTally,
  withReplays,
  type Club,
  type ReviewTally,
  type ReviewedShotRow,
} from '@oga/core'
import { useAuth } from '../../hooks/useAuth'
import { useUserBag } from '../../hooks/useUserBag'
import { useClubDispersion } from '../../pages/rounds/hooks/useClubDispersion'
import { GreenDiagram } from './GreenDiagram'
import { chromeSurface } from './map/PaperChrome'
import type { PlacedPoint } from './RoundMap'
import { ShotRow } from './HoleReviewShotRow'
import { HoleGreenStimp, StimpInput } from '../rounds/StimpField'
import { useDialogFocus } from '../../hooks/useDialogFocus'
export type { ReviewedShotRow }

interface HoleReviewSheetProps {
  open: boolean
  holeNumber: number
  par: number
  totalPar: number
  pinLat: number | null
  pinLng: number | null
  /** Tap markers — each marker N is the START position of shot N.
   *  End-of-shot for shot N is marker N+1; for the final shot it is
   *  the pin (assumed holed). */
  placedPoints: PlacedPoint[]
  /** The hole's already-stored shots. Used only to seed `shotResult: 'ob'`
   *  onto the hydrated rows so (a) the score ticker counts the penalty
   *  stroke a mobile live-capture recorded, and (b) `saveReviewedHole` can
   *  derive `ob` from the row alone — matching mobile — instead of OR-ing in
   *  the stored flag, which cannot be cleared from this sheet once set.
   *  Keyed by shot number and gated on an equal count, for the same reason
   *  saveReviewedHole's snapshot is: `placedPoints` is never seeded from
   *  stored shots, so a re-placement with a different shot count has no
   *  correspondence to them and a stale flag would land on the wrong shot. */
  storedShots?: ReadonlyArray<{ shotNumber: number; ob?: boolean | null; penalty?: boolean | null }>
  saving: boolean
  /** "Edit on map" — close the sheet and let the user drag markers. */
  onEditOnMap: () => void
  onSave: (
    rows: ReviewedShotRow[],
    summary: { score: number; putts: number; penalties: number },
    /** This green typed before the hole had a row: saved with the hole. */
    greenStimp?: number | null,
  ) => void | Promise<void>
  /** This green (#1873): the hole's own stimp, saved as it's typed once the
   *  hole has a row; before that (a first save), it goes with the save. */
  green: { holeScore: { id: string; round_id: string; green_stimp: number | null } | null; courseStimp: number | null }
}


export function HoleReviewSheet({
  open,
  holeNumber,
  par,
  pinLat,
  pinLng,
  placedPoints,
  storedShots,
  saving,
  onEditOnMap,
  onSave,
  green,
}: HoleReviewSheetProps) {
  const [rows, setRows] = useState<ReviewedShotRow[]>([])
  // Score / putts / penalties are editable tickers on the summary. Score and
  // putts pre-fill from the shots you placed (shot count, green-lie shots);
  // penalties is the one number no marker implies. All three become the
  // authoritative hole_scores values on save. #791
  const [tally, setTally] = useState<ReviewTally>({ score: 0, putts: 0, penalties: 0 })
  const { score, putts, penalties } = tally
  const belowShots = scoreBelowShots(score, rows.length)
  // The Score ticker set by hand: the player has checked a seeded score the
  // last row doesn't hole (#1909).
  const [scoreSetByHand, setScoreSetByHand] = useState(false)
  const unchecked = reviewScoreUnchecked(rows, scoreSetByHand)
  // A score that is unchecked or can't be saved is never named (#1897).
  const named = reviewNamedScore(score, rows, scoreSetByHand)
  // Which putt row (by shotNumber) has the on-demand aimer open, if any.
  // The read tool is a full-sheet overlay — never auto-opens. #791
  const [aimingShot, setAimingShot] = useState<number | null>(null)
  // This green typed while the hole has no row yet: undefined = untouched;
  // 'bad' = not a stimp (outside 5–16).
  const [greenDraft, setGreenDraft] = useState<number | null | undefined | 'bad'>(undefined)
  // This green saved as it's typed (the hole has a row) holds a value that isn't a stimp.
  const [greenBad, setGreenBad] = useState(false)
  // Each Save refused over This green bumps it: the box shakes, takes focus
  // and is read out (StimpInput, as the shot editor, #1896).
  const [greenRefusals, setGreenRefusals] = useState(0)

  // Read the latest placedPoints inside the effect via ref so the effect
  // doesn't re-fire (and clobber user edits) just because the parent
  // returned a new array reference.
  const placedPointsRef = useRef(placedPoints)
  placedPointsRef.current = placedPoints
  const storedShotsRef = useRef(storedShots)
  storedShotsRef.current = storedShots
  // The club guess matches the typical distances My Bag shows: measured once
  // a club has enough shots, else the typed estimate (#1052).
  const { user } = useAuth()
  const { bag } = useUserBag()
  const { byClub } = useClubDispersion(user?.id)
  const userBag = useMemo(
    () =>
      bag.map((c) => {
        const d = byClub.get(c.club_type as Club)
        const t = clubTypicalDistance(d?.medianDistanceYards, d?.sampleSize ?? 0, c.typical_distance_yards)
        return { club_type: c.club_type, typical_distance_yards: t?.yards ?? null }
      }),
    [bag, byClub],
  )
  const userBagRef = useRef(userBag)
  userBagRef.current = userBag

  // Hydrate rows from the placed coordinates once per (hole, open). After
  // hydration the user's typing/dropdown choices are the source of truth —
  // dragging markers updates coords, but does NOT rebuild rows and erase
  // edits. The sheet re-hydrates fresh on next open.
  const hydratedHoleRef = useRef<number | null>(null)
  useEffect(() => {
    if (!open) {
      hydratedHoleRef.current = null
      return
    }
    if (hydratedHoleRef.current === holeNumber) return
    hydratedHoleRef.current = holeNumber
    setGreenDraft(undefined)
    setGreenBad(false)
    setGreenRefusals(0)
    setScoreSetByHand(false)
    // When pin coords are unavailable (course has no OSM hole layout and
    // the user hasn't manually placed a pin), build rows directly from
    // placed points: end of shot N is the next placed point, last shot
    // ends at itself, and distance-to-pin reads 0. The user picks club /
    // lie manually since we can't infer them from a missing pin context.
    const points = placedPointsRef.current
    const baseRows: ReviewedShotRow[] =
      pinLat != null && pinLng != null
        ? buildInitialRows(points, par, pinLat, pinLng, userBagRef.current)
        : points.map((p, idx) => {
            const isLast = idx === points.length - 1
            const next = isLast ? p : points[idx + 1]!
            return {
              shotNumber: idx + 1,
              club: 'driver',
              lieType: idx === 0 ? 'tee' : 'fairway',
              startLat: p.lat,
              startLng: p.lng,
              endLat: next.lat,
              endLng: next.lng,
              distanceYards: haversineYards(p.lat, p.lng, next.lat, next.lng),
              distanceToPin: 0,
              isLastShot: isLast,
            }
          })
    // Seed OB from the hole's already-stored shots BEFORE anything reads the
    // rows. Web has no live capture, so buildInitialRows / the no-pin
    // fallback never set `shotResult`; without this the
    // sheet shows no OB chip for a hole marked OB on mobile and seeds the
    // score one stroke low, then persists that lower value over a correct
    // one. Keyed by shot number (not position) and gated on an equal count,
    // for the same reason saveReviewedHole's snapshot is: `placedPoints` is
    // a fresh placement with no correspondence to the stored shots, so on a
    // count mismatch dropping the flag is correct and moving it to a
    // different shot would be worse (#839).
    const stored = storedShotsRef.current ?? []
    let seeded = baseRows
    if (stored.length === baseRows.length) {
      const byNumber = new Map(stored.map((s) => [s.shotNumber, s]))
      // Penalty too: the result picker sends its full value, so an unseeded
      // row would write penalty:false over a stored true once touched.
      seeded = baseRows.map((row) => {
        const s = byNumber.get(row.shotNumber)
        return {
          ...row,
          ...(s?.ob === true ? { shotResult: 'ob' as const } : {}),
          ...(s?.penalty === true ? { penalty: true } : {}),
        }
      })
    }
    // A re-tee keeps the OB / penalty shot's lie (#1098) and that shot loses its
    // ~0 yd finish (#1908): reads the flags seeded above.
    seeded = withReplays(seeded)
    setRows(seeded)
    // Counts the OB the seed above applied (#839, #963); edits after this move
    // the tickers through applyReviewRowEdit, since this effect does not re-run.
    setTally(seedReviewTally(seeded))
  }, [open, holeNumber, par, pinLat, pinLng])

  // Slide-in: mount at translateY(100%), flip to 0 next frame so CSS
  // transition runs. Two rAFs to ensure the initial style commits first.
  const [slidIn, setSlidIn] = useState(false)
  useEffect(() => {
    if (!open) {
      setSlidIn(false)
      return
    }
    const a = requestAnimationFrame(() => {
      const b = requestAnimationFrame(() => setSlidIn(true))
      return () => cancelAnimationFrame(b)
    })
    return () => cancelAnimationFrame(a)
  }, [open])

  const sheet = useRef<HTMLDivElement>(null)
  useDialogFocus(open, sheet, onEditOnMap)

  if (!open) return null

  const vsPar = named > 0 ? named - par : null

  return (
    <div
      ref={sheet}
      role="dialog"
      aria-modal="true"
      aria-label={`Hole ${holeNumber} review`}
      tabIndex={-1}
      className="review-sheet"
      style={{
        outline: 'none',
        ...chromeSurface,
        position: 'absolute',
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        borderTop: '1px solid #1C211C',
        borderTopLeftRadius: 3,
        borderTopRightRadius: 3,
        display: 'flex',
        flexDirection: 'column',
        transform: slidIn ? 'translateY(0)' : 'translateY(48px)',
        opacity: slidIn ? 1 : 0,
        // Fill the whole map area and sit above the map HUD (EXP / rail /
        // PATTERN / aim overlays) so nothing bleeds over the summary. #791
        zIndex: 40,
      }}
    >
      <div style={{ padding: '16px 22px 14px' }}>
        {/* LIV-02: a measurement of the score, never praise. */}
        <h2
          key={holeReviewHeadline(holeNumber, par, named)}
          className="review-headline serif-italic text-caddie-ink"
          style={{ fontSize: 26, fontWeight: 500, lineHeight: 1.15 }}
        >
          {holeReviewHeadline(holeNumber, par, named)}
        </h2>
        <div className="text-caddie-ink" style={{ fontSize: 13, marginTop: 2, marginBottom: 12 }}>
          {named > 0 ? `Hole ${holeNumber} · par ${par}` : '\u00a0'}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Ticker
            label="Score"
            value={score}
            onChange={(n) => {
              setScoreSetByHand(true)
              setTally((t) => ({ ...t, score: n }))
            }}
            vsPar={vsPar}
            mark={vsPar != null ? <DrawnGolfMark toPar={vsPar} seed={holeNumber} /> : null}
          />
          <Ticker label="Putts" value={putts} onChange={(n) => setTally((t) => ({ ...t, putts: n }))} />
          <Ticker
            label="Penalties"
            value={penalties}
            onChange={(n) => setTally((t) => ({ ...t, penalties: n }))}
            amber
          />
        </div>
      </div>

      <div
        style={{
          overflowY: 'auto',
          padding: '4px 22px 14px',
          flex: 1,
          minHeight: 0,
          borderTop: '1px solid #D9D2BF',
        }}
      >
        {rows.length === 0 ? (
          <div
            className="text-caddie-ink"
            style={{ padding: '22px 0', fontSize: 14 }}
          >
            No placed shots. Drop pins on the map and try again.
          </div>
        ) : (
          <>
          <div className="font-serif text-caddie-ink" style={{ fontSize: 16, paddingTop: 12, paddingBottom: 2 }}>
            Your shots{' '}
            <span className="font-sans text-caddie-ink-dim" style={{ fontSize: 13 }}>
              optional
            </span>
          </div>
          {rows.map((row, idx) => (
            <ShotRow
              key={row.shotNumber}
              row={row}
              stroke={reviewedShotStroke(rows, idx)}
              shotYards={reviewedShotYards(rows, idx)}
              onOpenAimer={() => setAimingShot(row.shotNumber)}
              onChange={(next) => {
                // `row` is this render's rows[idx]. The tally moves here, not
                // inside the setRows updater: Strict Mode runs updaters twice
                // and would count the edit twice (#839).
                setTally((t) => applyReviewRowEdit(t, row, next))
                setRows((prev) => reviewRowsAfterEdit(prev, idx, next))
              }}
            />
          ))}
          </>
        )}
        <section aria-label="This green" style={{ display: 'grid', gap: 8, paddingTop: 18, paddingBottom: 8 }}>
          <h3 className="font-serif text-caddie-ink" style={{ fontSize: 16, fontWeight: 500 }}>
            This green
          </h3>
          {green.holeScore ? (
            <HoleGreenStimp
              key={green.holeScore.id}
              holeScore={green.holeScore}
              courseStimp={green.courseStimp}
              refusals={greenRefusals}
              onBad={setGreenBad}
            />
          ) : (
            <StimpInput
              key={`draft-${holeNumber}`}
              label={THIS_GREEN_LABEL}
              caption={THIS_GREEN_CAPTION}
              stored={null}
              prefill={green.courseStimp ?? STIMP_DEFAULT}
              onChange={(v) => setGreenDraft(v === undefined ? 'bad' : v)}
              refusals={greenRefusals}
            />
          )}
        </section>
      </div>

      {/* The server refuses a score below the hole's shot rows (0065, #1894). */}
      {belowShots ? (
        <p role="status" className="text-caddie-neg" style={{ fontSize: 13, padding: '8px 16px 0', flexShrink: 0 }}>
          {reviewScoreMessage(score, rows.length)}
        </p>
      ) : (
        unchecked && (
          // Soft: Save stays on (owner: prefill and warn).
          <p role="status" className="text-caddie-warn" style={{ fontSize: 13, padding: '8px 16px 0', flexShrink: 0 }}>
            {REVIEW_SCORE_CHECK_MESSAGE}
          </p>
        )
      )}
      <div
        style={{
          display: 'flex',
          gap: 8,
          padding: '10px 12px 13px',
          borderTop: '1px solid #1C211C',
          flexShrink: 0,
        }}
      >
        <div className="hidden flex-1 sm:block" />
        <button type="button" onClick={onEditOnMap} className="key flex-1 sm:flex-none">
          Edit on map
        </button>
        <button
          type="button"
          onClick={() => {
            // This green outside 5–16 refuses the save, as the shot editor does.
            if (green.holeScore ? greenBad : greenDraft === 'bad') {
              setGreenRefusals((n) => n + 1)
              return
            }
            void onSave(rows, tally, green.holeScore || greenDraft === 'bad' ? undefined : greenDraft)
          }}
          disabled={saving || rows.length === 0 || belowShots}
          className="key key-primary flex-1 sm:flex-none"
          style={{ fontSize: 16, fontWeight: 700 }}
        >
          {saving ? 'Saving…' : 'Save & next hole'}
        </button>
      </div>

      {aimingShot != null &&
        (() => {
          const idx = rows.findIndex((r) => r.shotNumber === aimingShot)
          if (idx < 0) return null
          return (
            <AimerOverlay
              row={rows[idx]!}
              stroke={reviewedShotStroke(rows, idx)}
              onChange={(next) =>
                setRows((prev) => {
                  const copy = prev.slice()
                  copy[idx] = next
                  return copy
                })
              }
              onClose={() => setAimingShot(null)}
            />
          )
        })()}
    </div>
  )
}

function Ticker({
  label,
  value,
  onChange,
  vsPar,
  amber,
  mark,
}: {
  label: string
  value: number
  onChange: (n: number) => void
  vsPar?: number | null
  amber?: boolean
  /** The scorecard's pencil mark drawn round the number (Score only). */
  mark?: ReactNode
}) {
  const vsParText = vsPar == null ? null : formatToPar(vsPar)
  // Muted brick over par, forest under, ink at even — never a bright red.
  const vsParColor =
    vsPar == null || vsPar === 0 ? '#8A8B7E' : vsPar > 0 ? '#A33A2A' : '#1F3D2C'
  const step = (delta: number, disabled: boolean) => (
    <button
      type="button"
      aria-label={`${label} ${delta < 0 ? 'minus' : 'plus'} 1`}
      onClick={() => onChange(Math.max(0, value + delta))}
      disabled={disabled}
      className="key"
      style={{ padding: 0, fontSize: 22, fontWeight: 400 }}
    >
      {delta < 0 ? '−' : '+'}
    </button>
  )
  return (
    <div
      className="review-ticker"
      style={{
        flex: 1,
        minWidth: 0,
        background: '#FBF8F1',
        border: '1px solid #1C211C',
        borderRadius: 3,
        padding: '6px 4px 9px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'stretch',
        gap: 4,
      }}
    >
      <span className="text-caddie-ink" style={{ fontSize: 12, textAlign: 'center' }}>
        {label}
        {vsParText && (
          <span style={{ color: vsParColor }}> · {vsParText}</span>
        )}
      </span>
      <div className="review-ticker-row">
        {step(-1, value === 0)}
        <span
          className="review-ticker-value serif-italic tabular"
          style={{
            position: 'relative',
            fontSize: 32,
            lineHeight: 1,
            textAlign: 'center',
            color: amber && value > 0 ? '#A66A1F' : '#1C211C',
          }}
        >
          {mark}
          <span style={{ position: 'relative' }}>{value}</span>
        </span>
        {step(1, false)}
      </div>
    </div>
  )
}


const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// The scorecard's golf mark (birdie ring, eagle two rings, bogey square)
// drawn by hand round the Score as it changes, as on mobile; under reduced
// motion it is simply there. Centred on its parent.
const MARK_BOX = 62
const MARK_VIEW = MARK_BOX / 1.02
function DrawnGolfMark({ toPar, seed }: { toPar: number; seed: number }) {
  const marks = useMemo(() => marksFor(toPar, seed), [toPar, seed])
  const [t, setT] = useState(() => (reducedMotion() ? 1e9 : 0))
  useEffect(() => {
    if (reducedMotion()) return
    const dur = marksDuration(marks)
    let raf = 0
    let t0 = 0
    const step = (now: number) => {
      if (!t0) t0 = now
      const e = now - t0
      setT(e >= dur ? 1e9 : e)
      if (e < dur) raf = requestAnimationFrame(step)
    }
    setT(0)
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [marks])
  const d = useMemo(() => marksPath(marks, t), [marks, t])
  if (!d) return null
  return (
    <svg
      aria-hidden
      width={MARK_BOX}
      height={MARK_BOX}
      viewBox={`${-MARK_VIEW / 2} ${-MARK_VIEW / 2} ${MARK_VIEW} ${MARK_VIEW}`}
      style={{
        position: 'absolute',
        left: '50%',
        top: '50%',
        marginLeft: -MARK_BOX / 2,
        marginTop: -MARK_BOX / 2,
        pointerEvents: 'none',
      }}
    >
      <path d={d} fill="#353430" opacity={0.85} />
    </svg>
  )
}

// The on-demand read tool: a full-sheet overlay hosting the draggable green
// aimer. Setting the aim also derives the horizontal break line (aim off the
// pin = the read), mirroring the old putting sheet. #791
function AimerOverlay({
  row,
  stroke,
  onChange,
  onClose,
}: {
  row: ReviewedShotRow
  stroke: number
  onChange: (next: ReviewedShotRow) => void
  onClose: () => void
}) {
  // The length Save writes; null with no pin known (#660).
  const distanceFt = reviewedPuttLengthFt(row)
  const root = useRef<HTMLDivElement>(null)
  useDialogFocus(true, root, onClose)
  const breakDirection =
    combinedBreakDirection({
      vertical: row.breakDirectionVertical ?? null,
      horizontal: row.breakDirectionHorizontal ?? null,
    }) ?? 'straight'
  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={`Read the green, shot ${stroke}`}
      tabIndex={-1}
      style={{
        outline: 'none',
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        ...chromeSurface,
        zIndex: 50,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div
        style={{
          padding: '16px 22px 12px',
          borderBottom: '1px solid #D9D2BF',
        }}
      >
        <div
          className="font-serif text-caddie-ink"
          style={{ fontSize: 22, fontWeight: 500, fontStyle: 'italic' }}
        >
          Aim &amp; break
        </div>
        <div className="text-caddie-ink" style={{ fontSize: 13, marginTop: 2 }}>
          Shot {stroke} · read the green
        </div>
      </div>
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: '18px 22px',
        }}
      >
        <GreenDiagram
          distanceFt={distanceFt}
          aimOffsetInches={row.aimOffsetInches ?? 0}
          breakDirection={breakDirection}
          onAimChange={(n) =>
            onChange({
              ...row,
              aimOffsetInches: n,
              breakDirectionHorizontal: horizontalBreakFromAim(n),
            })
          }
        />
      </div>
      <div
        style={{
          padding: '10px 12px 13px',
          borderTop: '1px solid #1C211C',
        }}
      >
        <button
          type="button"
          onClick={onClose}
          className="key key-primary"
          style={{
            width: '100%',
            fontSize: 14,
            fontWeight: 600,
            letterSpacing: '0.02em',
          }}
        >
          Save read
        </button>
      </div>
    </div>
  )
}

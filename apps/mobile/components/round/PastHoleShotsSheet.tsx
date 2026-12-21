import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native'
import {
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler'
import Animated from 'react-native-reanimated'
import { useSwipeToDismiss } from '../ui/useSwipeToDismiss'
import {
  DEFAULT_BAG,
  LIE_TYPE_LABELS,
  combinedBreakDirection,
  horizontalBreakFromAim,
  LIE_TYPES,
  draftToShotUpdate,
  formatClubLabel,
  formatDistance,
  formatPuttDistance,
  savedPuttFt,
  isPuttShot,
  shotRowToDraft,
  summarizePuttParts,
  summarizeShotParts,
  type BreakDirectionHorizontal,
  type BreakDirectionVertical,
  type Club,
  type DistanceUnit,
  type DraftShot,
  type LieType,
  STIMP_DEFAULT,
  THIS_GREEN_CAPTION,
  THIS_GREEN_LABEL,
} from '@oga/core'
import type { Database } from '@oga/supabase'
import { supabase, userMessage } from '../../lib/supabase'
import { useUserBag } from '../../hooks/useUserBag'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { TYPE } from '../../lib/typography'
import { Key, KeyText, PaperSurface, Rocker } from '../paper/Paper'
import {
  ClubPicker,
  PickerField,
  ResultPicker,
  RockerRows,
  PuttMissRows,
  SlopeGrid,
  useStackedLabels,
  type Opt,
  type ResultValue,
} from '../paper/Pickers'
import { Icon } from '../paper/icons'
import { GreenDiagram } from './GreenDiagram'
import { HoleGreenStimp, StimpInput, writeHoleGreenStimp } from './StimpField'
import { FONT_CAP, GAP, P, R } from '../paper/tokens'

type ShotRow = Database['public']['Tables']['shots']['Row']
type ShotUpdate = Database['public']['Tables']['shots']['Update']

const BREAK_LINE_OPTIONS: Opt<BreakDirectionHorizontal>[] = [
  { value: 'left_to_right', label: 'L → R' },
  { value: 'right_to_left', label: 'R → L' },
  { value: 'straight', label: 'Straight' },
]
const BREAK_SLOPE_OPTIONS: Opt<BreakDirectionVertical>[] = [
  { value: 'uphill', label: 'Uphill' },
  { value: 'flat', label: 'Level' },
  { value: 'downhill', label: 'Downhill' },
]

interface PastHoleShotsSheetProps {
  visible: boolean
  holeNumber: number | null
  par: number | null
  shots: ShotRow[]
  unit: DistanceUnit
  /**
   * When set (and `visible`), opens straight into this shot's editor rather
   * than the shot list — the past-round map's "Edit this shot" entry (#593).
   * Null/undefined → opens to the list (scorecard drill-down).
   */
  initialShotId?: string | null
  onClose: () => void
  onShotUpdated?: (shot: ShotRow) => void
  /** The empty list's way to the Map tab on this hole (#1913). */
  onPlaceOnMap: () => void
  /** This green (#1873), shown with a putt: the hole's own stimp. */
  green: HoleGreen | null
}

type HoleGreen = Parameters<typeof HoleGreenStimp>[0]

// Paper sheet chrome (#611 §19.6): chrome + grain, square top corners, one
// ink top border. The scrim sits behind it in the Modal.
const SHEET = {
  borderTopWidth: 1,
  borderColor: P.ink,
  borderTopLeftRadius: R,
  borderTopRightRadius: R,
} as const

export function PastHoleShotsSheet({
  visible,
  holeNumber,
  par,
  shots,
  unit,
  initialShotId,
  onClose,
  onShotUpdated,
  onPlaceOnMap,
  green,
}: PastHoleShotsSheetProps) {
  const { bag } = useUserBag({ seedIfEmpty: false })
  const clubs = bag.length > 0 ? bag : DEFAULT_BAG
  const [editingShot, setEditingShot] = useState<ShotRow | null>(null)
  // Return where the player came from: opened straight into a shot (the
  // past-round map's "Edit shot N") → closing the editor closes the sheet;
  // opened on the list (scorecard "Shots ›") → back to the list.
  const closeEditor = () => (initialShotId ? onClose() : setEditingShot(null))
  const [saving, setSaving] = useState(false)
  const insets = useSafeAreaInsets()

  const sortedShots = [...shots].sort((a, b) => a.shot_number - b.shot_number)

  // On open, jump into a specific shot's editor when the map's "Edit this
  // shot" passed an id; otherwise show the list. Runs only on open / id
  // change — deliberately NOT on `shots` changes, so saving an edit (which
  // mutates `shots`) doesn't reopen the editor after it closes to the list.
  useEffect(() => {
    if (!visible) return
    setEditingShot(
      initialShotId
        ? sortedShots.find((s) => s.id === initialShotId) ?? null
        : null,
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sortedShots intentionally omitted: re-saving shot details mutates `shots` and must not re-open the editor after it closes to the list
  }, [visible, initialShotId])

  async function handleSave(
    shotId: string,
    updates: ShotUpdate,
    next?: ShotRow | null,
    greenStimp?: number | null,
  ) {
    setSaving(true)
    // This green goes with the shot's Save (Cancel drops it). First, so a
    // failure leaves the shot's edits unwritten too; a shot failure after it
    // leaves the stimp written.
    if (greenStimp !== undefined && green) {
      const { error } = await writeHoleGreenStimp(green.holeScore, greenStimp)
      if (error) {
        setSaving(false)
        Alert.alert("Could not save this green's stimp", userMessage(error))
        return
      }
      green.onSaved?.(greenStimp)
    }
    const { data, error } = await supabase
      .from('shots')
      .update(updates)
      .eq('id', shotId)
      .select()
      .single()
    setSaving(false)
    if (error || !data) {
      // Keep the editor open (edits intact) but say so — the sheet used to
      // just sit there, reading as a dead Save button.
      Alert.alert('Save failed', error ? userMessage(error) : 'Could not save shot')
      return
    }
    onShotUpdated?.(data as ShotRow)
    // next set by the editor's prev/next nav; none closes the editor.
    if (next) setEditingShot(next)
    else closeEditor()
  }

  // One <Modal> with discriminated content (list vs editor) — NOT two
  // sibling Modals. iOS allows one presented modal per presenter, so the
  // old stacked-Modal edit flow silently failed to present (#293/#495).
  const { pan, cardStyle } = useSwipeToDismiss(onClose, visible)

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={editingShot ? closeEditor : onClose}
    >
      {/* GHRootView required for the swipe-to-dismiss pan: RN Modal is a
          separate native window on Android the app-root can't reach (#496). */}
      <GestureHandlerRootView style={{ flex: 1 }}>
      {/* Padding lifts the whole bottom sheet (putt Length, This green, the
          Save footer) above the keyboard. Android too: a Modal is its own
          window, which the activity's pan never moves (the keyboard covered
          This green). The modal fills the screen from y=0, so the KAV's frame
          matches the keyboard's screen coords. The sheet's own bottom inset
          goes under the keyboard rather than leaving a gap above it. */}
      <KeyboardAvoidingView
        behavior="padding"
        keyboardVerticalOffset={-insets.bottom}
        style={{ flex: 1, backgroundColor: P.scrim }}
      >
        <Pressable
          style={{ flex: 1 }}
          onPress={() => {
            // Tapping the scrim is how people dismiss a number pad (it has no
            // return key) — close the keyboard, don't discard the edit. Both
            // platforms on purpose: Android loses the edit the same way.
            if (Keyboard.isVisible()) Keyboard.dismiss()
            else if (editingShot) closeEditor()
            else onClose()
          }}
        />
        {editingShot ? (
          <EditShotSheet
            key={editingShot.id}
            shot={editingShot}
            allShots={sortedShots}
            holeNumber={holeNumber}
            unit={unit}
            clubs={clubs}
            saving={saving}
            onSave={(updates, next, greenStimp) => handleSave(editingShot.id, updates, next, greenStimp)}
            onClose={closeEditor}
            green={green}
          />
        ) : (
          <Animated.View style={[{ maxHeight: '80%' }, cardStyle]}>
            <PaperSurface style={[SHEET, { paddingBottom: insets.bottom + 12, flexShrink: 1 }]}>
              <GestureDetector gesture={pan}>
                <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 64, paddingLeft: 22 }}>
                  <View style={{ flex: 1, paddingVertical: 10 }}>
                    <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 26, lineHeight: 30, color: P.ink }]}>
                      Hole {holeNumber ?? '—'}
                    </Text>
                    <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 13, color: P.ink }]}>
                      {par != null ? `Par ${par} · ` : ''}
                      {sortedShots.length} shot{sortedShots.length === 1 ? '' : 's'}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Close hole shots"
                    onPress={onClose}
                    style={{ width: 44, height: 44, marginRight: 8, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Icon.x size={20} />
                  </Pressable>
                </View>
              </GestureDetector>

              {sortedShots.length === 0 ? (
                <View style={{ paddingHorizontal: 22, paddingTop: 12, paddingBottom: 18, borderTopWidth: 1, borderColor: P.line }}>
                  <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 15, lineHeight: 21 }]}>
                    No shots logged for this hole. Place them on the map, then
                    edit their details here.
                  </Text>
                  <Key
                    accessibilityLabel="Place on the map"
                    tone="primary"
                    onPress={onPlaceOnMap}
                    style={{ marginTop: 14, alignSelf: 'flex-start' }}
                    faceStyle={{ minHeight: 48, paddingHorizontal: 18 }}
                  >
                    <KeyText tone="primary" bold>Place on the map →</KeyText>
                  </Key>
                </View>
              ) : (
                <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 22 }}>
                  {sortedShots.map((s) => (
                    <ShotRowView
                      key={s.id}
                      shot={s}
                      unit={unit}
                      onPress={() => setEditingShot(s)}
                    />
                  ))}
                </ScrollView>
              )}
            </PaperSurface>
          </Animated.View>
        )}
      </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  )
}

function ShotRowView({
  shot,
  unit,
  onPress,
}: {
  shot: ShotRow
  unit: DistanceUnit
  onPress: () => void
}) {
  const isPutt = isPuttShot(shot.lie_type)
  const clubLabel = isPutt
    ? 'Putt'
    : shot.club
      ? formatClubLabel({ club_type: shot.club })
      : '—'
  const lieLabel = shot.lie_type ? LIE_TYPE_LABELS[shot.lie_type as LieType] : null
  const sub = isPutt
    ? // Same core summary as web's shot list: unit-aware length, "Past Left" (#1873).
      summarizePuttParts(shot, unit).join(' · ')
    : // Distance + the result axes ("Thin · Draw"), same helper as web's list.
      [lieLabel, ...summarizeShotParts(shot, null, unit)].filter(Boolean).join(' · ')

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Edit shot ${shot.shot_number}: ${clubLabel}`}
      onPress={onPress}
      style={{
        flexDirection: 'row',
        minHeight: 56,
        paddingVertical: 8,
        borderTopWidth: 1,
        borderColor: P.line,
        gap: 12,
        alignItems: 'center',
      }}
    >
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { width: 48, color: shot.ob === true ? P.neg : P.ink, fontSize: 13 }]}>
        Shot {shot.shot_number}
      </Text>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 20 }]}>{clubLabel}</Text>
          {shot.ob === true && (
            /* An OB shot and its stroke-and-distance re-hit sit on the same
               coordinate, so their map discs overlap and neither number is
               reliably legible. This row is the unambiguous answer to which
               shot went out of bounds (#839). */
            <Text maxFontSizeMultiplier={FONT_CAP}
              style={[
                TYPE.bodyBold,
                {
                  color: P.neg,
                  fontSize: 11,
                  borderWidth: 1.5,
                  borderColor: P.neg,
                  borderRadius: 2,
                  paddingHorizontal: 5,
                  paddingVertical: 1,
                },
              ]}
            >
              OB
            </Text>
          )}
        </View>
        {sub.length > 0 && (
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 13 }]}>{sub}</Text>
        )}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 13 }]}>Edit</Text>
        <Icon.next size={14} />
      </View>
    </Pressable>
  )
}

interface EditShotSheetProps {
  shot: ShotRow
  allShots: ShotRow[]
  holeNumber: number | null
  unit: DistanceUnit
  clubs: readonly { club_type: string; name?: string | null; loft?: number | null }[]
  saving: boolean
  onSave: (updates: ShotUpdate, next?: ShotRow | null, greenStimp?: number | null) => void
  onClose: () => void
  green: HoleGreen | null
}

// Edit-shot sheet (#611 §19.6 as amended by §19.9): P2 grouped rockers for
// every choose-one field, the fixed 3×2 slope grid, putt fields as rockers.
// Every axis is nullable, so tapping the active segment clears it — except
// Made/Missed, which is a boolean.
function EditShotSheet({
  shot,
  allShots,
  holeNumber,
  unit,
  clubs,
  saving,
  onSave,
  onClose,
  green,
}: EditShotSheetProps) {
  const insets = useSafeAreaInsets()
  const stacked = useStackedLabels()
  // This green as typed: undefined = untouched; 'bad' = outside 5–16, which
  // refuses Save (and ‹ ›) until fixed. Each refusal bumps `greenRefusals`.
  const [greenDraft, setGreenDraft] = useState<number | null | undefined | 'bad'>(undefined)
  const [greenRefusals, setGreenRefusals] = useState(0)
  const [draft, setDraft] = useState<DraftShot>(() => shotRowToDraft(shot))
  const edit = (patch: Partial<DraftShot>) => setDraft((d) => ({ ...d, ...patch }))
  const result: ResultValue = {
    contact: draft.contact ?? null,
    shape: draft.shape ?? null,
    startLine: draft.startLine ?? null,
    penalty: !!draft.penalty,
    ob: !!draft.ob,
  }

  const isPutt = isPuttShot(draft.lieType)

  // The bag in its own order, plus the shot's club when it isn't in the bag,
  // so the picker always shows what was saved (same as the live review sheet).
  const clubOptions = useMemo<Opt<string>[]>(() => {
    const typeCounts = new Map<string, number>()
    for (const c of clubs) typeCounts.set(c.club_type, (typeCounts.get(c.club_type) ?? 0) + 1)
    const base = clubs.map((c) => ({
      value: c.club_type,
      label: formatClubLabel(c, { hasDuplicateType: (typeCounts.get(c.club_type) ?? 0) > 1 }),
    }))
    if (shot.club && !base.some((o) => o.value === shot.club)) {
      return [{ value: shot.club, label: formatClubLabel({ club_type: shot.club }) }, ...base]
    }
    return base
  }, [clubs, shot.club])

  const idx = allShots.findIndex((s) => s.id === shot.id)
  const prevShot = idx > 0 ? allShots[idx - 1]! : null
  const nextShot =
    idx >= 0 && idx < allShots.length - 1 ? allShots[idx + 1]! : null

  const puttFt = isPuttShot(shot.lie_type) ? savedPuttFt(shot) : null
  const toPin =
    puttFt != null
      ? `${formatPuttDistance(puttFt, unit)} to the hole`
      : shot.distance_to_target != null
        ? `${formatDistance(shot.distance_to_target, unit)} to the pin`
        : null
  const subtitle = [holeNumber != null ? `Hole ${holeNumber}` : null, toPin].filter(Boolean).join(' · ')

  const buildUpdates = () => draftToShotUpdate(draft)
  const save = (next?: ShotRow | null) => {
    if (greenDraft !== 'bad') return onSave(buildUpdates(), next, greenDraft)
    // Only while the field shows (a putt); otherwise the bad entry is dropped.
    if (isPutt) setGreenRefusals((n) => n + 1)
    else onSave(buildUpdates(), next)
  }

  const { pan, cardStyle } = useSwipeToDismiss(onClose)
  const scrollRef = useRef<ScrollView>(null)
  const scrollY = useRef(0)

  const lieField = (
    <PickerField title="Lie">
      <RockerRows options={LIE_TYPES.map((lt) => ({ value: lt, label: LIE_TYPE_LABELS[lt] }))} value={draft.lieType ?? null} onChange={(v) => edit({ lieType: v ?? undefined })} />
    </PickerField>
  )

  const stepKey = (dir: 'prev' | 'next', target: ShotRow | null) => (
    <Key
      accessibilityLabel={dir === 'prev' ? 'Previous shot' : 'Next shot'}
      disabled={!target || saving}
      onPress={() => save(target)}
      faceStyle={{ width: 44, height: 44 }}
    >
      {dir === 'prev' ? (
        <Icon.prev size={22} color={!target || saving ? P.ink35 : P.ink} />
      ) : (
        <Icon.next size={22} color={!target || saving ? P.ink35 : P.ink} />
      )}
    </Key>
  )

  return (
    <Animated.View style={[{ maxHeight: '90%' }, cardStyle]}>
      <PaperSurface style={[SHEET, { flexShrink: 1 }]}>
        <GestureDetector gesture={pan}>
          <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 72, paddingLeft: 22, paddingRight: 8, gap: GAP }}>
            <View style={{ flex: 1, minWidth: 0, paddingVertical: 10 }}>
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { fontSize: 26, lineHeight: 30, color: P.ink }]}>
                Shot {shot.shot_number}
                {allShots.length > 1 ? <Text maxFontSizeMultiplier={FONT_CAP} style={{ fontSize: 18 }}>{` of ${allShots.length}`}</Text> : null}
              </Text>
              {subtitle.length > 0 && <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { fontSize: 13, color: P.ink }]}>{subtitle}</Text>}
            </View>
            {stepKey('prev', prevShot)}
            {stepKey('next', nextShot)}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close shot editor"
              onPress={onClose}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon.x size={20} />
            </Pressable>
          </View>
        </GestureDetector>

        <ScrollView
          ref={scrollRef}
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ paddingHorizontal: 22, paddingBottom: 8 }}
          showsVerticalScrollIndicator={false}
          onScroll={(e) => (scrollY.current = e.nativeEvent.contentOffset.y)}
          scrollEventThrottle={32}
          // The keyboard shrinks this scroller: bring the focused field back into view.
          onLayout={() => keepFocusedInView(scrollRef.current, scrollY.current)}
        >
          {isPutt ? (
            <>
              {lieField}
              <PickerField title="Putt">
                <Rocker
                  options={[
                    { value: 'made', label: 'Made' },
                    { value: 'missed', label: 'Missed' },
                  ]}
                  value={draft.puttMade ? 'made' : 'missed'}
                  onChange={(v) => v && edit({ puttMade: v === 'made' ? true : undefined })}
                />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { width: 52, fontSize: 12, color: P.ink }]}>Length</Text>
                  <TextInput
                    value={draft.puttDistanceFt != null ? String(draft.puttDistanceFt) : ''}
                    onChangeText={(t) => {
                      const digits = t.replace(/[^0-9]/g, '').slice(0, 3)
                      edit({ puttDistanceFt: digits === '' ? undefined : Number(digits) })
                    }}
                    keyboardType="number-pad"
                    placeholder="—"
                    placeholderTextColor={P.ink35}
                    accessibilityLabel="Putt distance in feet"
                    style={[
                      TYPE.kicker,
                      {
                        width: 80,
                        minHeight: 44,
                        paddingHorizontal: 12,
                        paddingVertical: 0,
                        fontSize: 15,
                        color: P.ink,
                        backgroundColor: P.raised,
                        borderWidth: 1,
                        borderColor: P.ink,
                        borderRadius: R,
                      },
                    ]}
                  />
                  <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.kicker, { fontSize: 14, color: P.ink }]}>ft</Text>
                </View>
              </PickerField>

              {/* Putt miss = two independent axes (CLAUDE.md) — never one picker. */}
              {!draft.puttMade && (
                <PickerField title="Miss">
                  <PuttMissRows
                    distance={draft.puttDistanceResult ?? null}
                    direction={draft.puttDirectionResult ?? null}
                    onDistance={(v) => edit({ puttDistanceResult: v ?? undefined })}
                    onDirection={(v) => edit({ puttDirectionResult: v ?? undefined })}
                    stacked={stacked}
                  />
                </PickerField>
              )}

              {green && (
                <PickerField title="This green">
                  <StimpInput
                    accessibilityLabel={THIS_GREEN_LABEL}
                    caption={THIS_GREEN_CAPTION}
                    stored={green.holeScore.green_stimp}
                    prefill={green.courseStimp ?? STIMP_DEFAULT}
                    // After a touch, undefined means "not a stimp".
                    onChange={(v) => setGreenDraft(v === undefined ? 'bad' : v)}
                    refusals={greenRefusals}
                  />
                </PickerField>
              )}
              <PickerField title="Break">
                <RockerRows label="Line" options={BREAK_LINE_OPTIONS} value={draft.breakDirectionHorizontal ?? null} onChange={(v) => edit({ breakDirectionHorizontal: v ?? undefined })} stacked={stacked} />
                <RockerRows label="Slope" options={BREAK_SLOPE_OPTIONS} value={draft.breakDirectionVertical ?? null} onChange={(v) => edit({ breakDirectionVertical: v ?? undefined })} stacked={stacked} />
              </PickerField>
              {/* The read (#1496), as on web's editor: aim off the pin also sets the break line. */}
              <PickerField title="Read">
                <GreenDiagram
                  distanceFt={draft.puttDistanceFt ?? null}
                  aimOffsetInches={draft.aimOffsetInches ?? 0}
                  breakDirection={
                    combinedBreakDirection({
                      vertical: draft.breakDirectionVertical ?? null,
                      horizontal: draft.breakDirectionHorizontal ?? null,
                    }) ?? 'straight'
                  }
                  onAimChange={(n) =>
                    edit({
                      aimOffsetInches: n,
                      breakDirectionHorizontal: horizontalBreakFromAim(n),
                    })
                  }
                />
              </PickerField>
            </>
          ) : (
            <>
              <PickerField title="Club">
                <ClubPicker clubs={clubOptions} value={draft.club ?? null} onChange={(v) => edit({ club: (v ?? undefined) as Club | undefined })} />
              </PickerField>
              {lieField}
              <PickerField title="Slope">
                <SlopeGrid
                  forward={draft.lieSlopeForward ?? null}
                  side={draft.lieSlopeSide ?? null}
                  onForward={(v) => edit({ lieSlopeForward: v ?? undefined })}
                  onSide={(v) => edit({ lieSlopeSide: v ?? undefined })}
                />
              </PickerField>
              <ResultPicker value={result} onChange={(v) => edit({ ...v, ob: !!v.ob })} withOb />
            </>
          )}
        </ScrollView>

        <View
          style={{
            flexDirection: 'row',
            gap: GAP,
            paddingHorizontal: 12,
            paddingTop: 10,
            paddingBottom: insets.bottom + 10,
            borderTopWidth: 1,
            borderColor: P.ink,
          }}
        >
          <Key accessibilityLabel="Cancel" onPress={onClose} style={{ flex: 1 }} faceStyle={{ minHeight: 49 }}>
            <KeyText>Cancel</KeyText>
          </Key>
          <Key
            accessibilityLabel="Save shot edits"
            tone="primary"
            disabled={saving}
            onPress={() => save()}
            style={{ flex: 1 }}
            faceStyle={{ minHeight: 49 }}
          >
            <KeyText tone="primary" bold size={16} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </KeyText>
          </Key>
        </View>
      </PaperSurface>
    </Animated.View>
  )
}

// Scrolls so the focused text field's bottom (plus a margin) sits inside the
// scroller, now at `offset`. Both are measured in the window, so the offset
// only places the scroll. No focused field, or one in view: nothing moves.
function keepFocusedInView(scroll: ScrollView | null, offset: number) {
  const input = TextInput.State.currentlyFocusedInput()
  const host = scroll?.getNativeScrollRef()
  if (!scroll || !input || !host) return
  host.measureInWindow((_sx, sy, _sw, sh) => {
    input.measureInWindow((_x, y, _w, h) => {
      const over = y + h + 16 - (sy + sh)
      if (over > 0) scroll.scrollTo({ y: offset + over, animated: false })
    })
  })
}

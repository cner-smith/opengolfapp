import { useCallback, useMemo, useState } from 'react'
import { AccessibilityInfo, DeviceEventEmitter, SectionList, Text, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { bestRound, isStaleEmptyRound, roundsByMonth, type RoundMonth } from '@oga/core'
import { deleteRound, getRoundsList } from '@oga/supabase'
import { supabase } from '../../lib/supabase'
import { logReadError } from '../../lib/offlineCache'
import { useAuth } from '../../hooks/useAuth'
import { clearScreenCache, getCached, setCached } from '../../lib/screenCache'
import { AppBar } from '../../components/ui/AppBar'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Entrance } from '../../components/ui/Entrance'
import { TYPE } from '../../lib/typography'
import { Key, KeyText, PaperSurface } from '../../components/paper/Paper'
import { PaperTile } from '../../components/paper/Section'
import { ImportHistoryLink } from '../../components/home/RoundCTAs'
import { RoundRow, type RoundRowData } from '../../components/home/RoundRow'
import { FONT_CAP, P } from '../../components/paper/tokens'

interface ListedRound extends RoundRowData {
  created_at: string
}

export default function RoundsList() {
  const { user } = useAuth()
  const router = useRouter()
  // Seed from the screen cache for an instant render on revisit; the
  // focus fetch below re-runs every visit and replaces it (#599).
  const [rounds, setRounds] = useState<ListedRound[]>(
    () => getCached<ListedRound[]>('roundsList') ?? [],
  )
  // The empty state waits for the first fetch, so a slow load doesn't flash
  // "No rounds yet" at a player who has rounds.
  const [loaded, setLoaded] = useState(() => getCached<ListedRound[]>('roundsList') != null)
  const [pendingDelete, setPendingDelete] = useState<{
    id: string
    name: string
  } | null>(null)
  const [deleting, setDeleting] = useState(false)

  // On focus, not mount: tab screens stay mounted, so a round ended after the
  // first visit would never appear (#1743; Home does the same, #705).
  useFocusEffect(
    useCallback(() => {
      if (!user) return
      let active = true
      getRoundsList(supabase, user.id, 500).then(({ data, error }) => {
        if (!active) return
        if (error) {
          logReadError('[rounds/getRecentRounds]', error)
          return
        }
        if (data) {
          // Old rounds with no scored hole stay out of the list (#1055).
          const kept = (data as ListedRound[]).filter((r) => !isStaleEmptyRound(r))
          setRounds(kept)
          setCached('roundsList', kept)
          setLoaded(true)
        }
      })
      return () => {
        active = false
      }
    }, [user?.id]),
  )

  const handleDelete = useCallback(
    async (id: string, courseName: string) => {
      if (!user) return
      setDeleting(true)
      try {
        const { error } = await deleteRound(supabase, id, user.id)
        if (error) throw error
        // Wipe ALL cached screens — a stale home/round-detail cache would
        // resurrect the deleted round as a ghost (#705 redux).
        clearScreenCache()
        // The round screen stays mounted behind this one; tell it (#613).
        DeviceEventEmitter.emit('oga:roundDeleted', id)
        setRounds((prev) => prev.filter((r) => r.id !== id))
        // Delay so VoiceOver doesn't swallow the announce while focus
        // shifts from the dismissing ConfirmDialog.
        setTimeout(() => {
          AccessibilityInfo.announceForAccessibility(
            `Deleted round at ${courseName}`,
          )
        }, 120)
      } finally {
        setDeleting(false)
        setPendingDelete(null)
      }
    },
    [user],
  )

  // The best whole round of the newest 20 carries its pencil ring (#1723).
  const best = useMemo(() => bestRound(rounds, 20), [rounds])

  // A scorebook breaks by month (#1633): each month heads its rounds with its
  // count and average, and the heading sticks while its rounds scroll by.
  const months = useMemo(() => roundsByMonth(rounds), [rounds])
  const firstMonth = months[0]?.key

  const renderRound = useCallback(
    ({ item: r, index, section }: { item: ListedRound; index: number; section: RoundMonth<ListedRound> }) => {
      const row = (
        <RoundRow
          round={r}
          onRequestDelete={(id, name) => setPendingDelete({ id, name })}
          bestOf={r.id === best?.id ? best.of : undefined}
        />
      )
      // Stagger only the first screenful; rows further down mount as they scroll in.
      return section.key === firstMonth && index < 8 ? <Entrance index={index}>{row}</Entrance> : row
    },
    [best, firstMonth],
  )

  return (
    <PaperSurface style={{ flex: 1 }}>
      <AppBar title="All rounds" />
      {/* A virtualised list, not a ScrollView: it holds up to 500 rounds, each
          a Swipeable, and only the rows on screen should mount. */}
      <SectionList
        sections={months}
        keyExtractor={(r) => r.id}
        renderItem={renderRound}
        renderSectionHeader={({ section }) => <MonthHead month={section} />}
        stickySectionHeadersEnabled
        initialNumToRender={12}
        windowSize={7}
        contentContainerStyle={{
          paddingHorizontal: 18,
          paddingTop: 12,
          paddingBottom: 28,
        }}
        ListEmptyComponent={
          !loaded ? null : (
          <Entrance index={0}>
            <PaperTile style={{ marginTop: 18 }} innerStyle={{ padding: 22 }}>
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 22 }]}>
                No rounds yet.
              </Text>
              <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 14, lineHeight: 20, marginTop: 8, marginBottom: 18 }]}>
                Log your first round, or bring your history from another app, to start tracking strokes gained.
              </Text>
              <Key
                tone="primary"
                accessibilityLabel="Log a round"
                onPress={() => router.push('/(app)/round/new?mode=past')}
                faceStyle={{ minHeight: 50 }}
              >
                <KeyText tone="primary" bold size={15}>
                  Log a round
                </KeyText>
              </Key>
              <View style={{ marginTop: 10 }}>
                <ImportHistoryLink />
              </View>
            </PaperTile>
          </Entrance>
          )
        }
      />
      <ConfirmDialog
        visible={!!pendingDelete}
        title="Delete this round?"
        message={
          pendingDelete
            ? `${pendingDelete.name} will be removed along with its hole scores and shots. This cannot be undone.`
            : undefined
        }
        confirmLabel="Delete"
        destructive
        busy={deleting}
        onConfirm={async () => {
          if (pendingDelete)
            await handleDelete(pendingDelete.id, pendingDelete.name)
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </PaperSurface>
  )
}

// A month's heading: Fraunces italic 15 on an ink hairline, its count and
// average right; opaque paper, as it sticks over the rows.
function MonthHead({ month }: { month: RoundMonth<ListedRound> }) {
  const meta = `${month.count} round${month.count === 1 ? '' : 's'}${month.average != null ? ` · ${month.average.toFixed(1)}` : ''}`
  return (
    <View
      accessibilityRole="header"
      style={{
        flexDirection: 'row',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        backgroundColor: P.chrome,
        borderTopWidth: 1,
        borderBottomWidth: 1,
        borderTopColor: P.ink,
        borderBottomColor: P.line,
        paddingTop: 10,
        paddingBottom: 6,
        paddingHorizontal: 4,
      }}
    >
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 15 }]}>
        {month.title}
      </Text>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 13, fontVariant: ['tabular-nums'] }]}>
        {meta}
      </Text>
    </View>
  )
}

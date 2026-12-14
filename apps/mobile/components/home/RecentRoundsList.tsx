import { Pressable, Text, View } from 'react-native'
import { Link } from 'expo-router'
import { TYPE } from '../../lib/typography'
import { SectionHead } from '../paper/Section'
import { RoundRow, type RoundRowData } from './RoundRow'

export type RecentRoundRow = RoundRowData

interface RecentRoundsListProps {
  rounds: RecentRoundRow[]
  onRequestDelete: (id: string, name: string) => void
}

export function RecentRoundsList({
  rounds,
  onRequestDelete,
}: RecentRoundsListProps) {
  return (
    <View style={{ marginBottom: 28 }}>
      <SectionHead title="Recent rounds" />
      {rounds.length === 0 ? (
        <Text style={[TYPE.body, { color: '#8A8B7E', fontSize: 13 }]}>No rounds yet.</Text>
      ) : (
        <View style={{ borderTopWidth: 1, borderColor: '#D9D2BF' }}>
          {rounds.slice(0, 5).map((r) => (
            <RoundRow key={r.id} round={r} onRequestDelete={onRequestDelete} />
          ))}
          {rounds.length > 5 && (
            <Link href="/(app)/rounds" asChild>
              <Pressable
                accessibilityRole="link"
                accessibilityLabel="See all rounds"
                style={{
                  paddingVertical: 14,
                  paddingHorizontal: 4,
                  alignItems: 'flex-end',
                }}
              >
                <Text style={[TYPE.body, { color: '#8A8B7E', fontSize: 13 }]}>
                  See all rounds →
                </Text>
              </Pressable>
            </Link>
          )}
        </View>
      )}
    </View>
  )
}

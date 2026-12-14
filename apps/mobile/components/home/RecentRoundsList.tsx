import { Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { TYPE } from '../../lib/typography'
import { SectionHead } from '../paper/Section'
import { RoundRow, type RoundRowData } from './RoundRow'
import { SeeAllLink } from './RoundCTAs'

export type RecentRoundRow = RoundRowData

interface RecentRoundsListProps {
  rounds: RecentRoundRow[]
  onRequestDelete: (id: string, name: string) => void
}

export function RecentRoundsList({
  rounds,
  onRequestDelete,
}: RecentRoundsListProps) {
  const router = useRouter()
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
            <SeeAllLink
              label="See all rounds"
              accessibilityLabel="See all rounds"
              onPress={() => router.push('/(app)/rounds')}
              style={{ alignSelf: 'flex-end', marginTop: 4, paddingHorizontal: 4 }}
            />
          )}
        </View>
      )}
    </View>
  )
}

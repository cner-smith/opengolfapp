import { Text } from 'react-native'
import { TYPE } from '../../../lib/typography'
import { Key, KeyText, PaperSurface } from '../../paper/Paper'
import { FONT_CAP, P } from '../../paper/tokens'

// A past round that didn't load: plain words and a retry, never the raw fetch
// error (#1837). Split out of round/[id]/index.tsx to keep it under the cap.
export function RoundLoadError({
  notFound,
  onRetry,
  onLeave,
}: {
  notFound: boolean
  onRetry: () => void
  onLeave: () => void
}) {
  return (
    <PaperSurface style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 22 }}>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 24, textAlign: 'center', marginBottom: 10 }]}>
        {notFound ? 'Round not found.' : "Couldn't load this round."}
      </Text>
      <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink, fontSize: 15, lineHeight: 21, textAlign: 'center', marginBottom: 22 }]}>
        {notFound ? 'It may have been deleted.' : 'Check your connection and try again.'}
      </Text>
      {!notFound && (
        <Key
          accessibilityLabel="Try again"
          tone="primary"
          onPress={onRetry}
          style={{ alignSelf: 'stretch', marginBottom: 10 }}
          faceStyle={{ minHeight: 49 }}
        >
          <KeyText tone="primary" bold size={16}>
            Try again
          </KeyText>
        </Key>
      )}
      <Key accessibilityLabel="Back to home" onPress={onLeave} style={{ alignSelf: 'stretch' }} faceStyle={{ minHeight: 49 }}>
        <KeyText>Back to home</KeyText>
      </Key>
    </PaperSurface>
  )
}

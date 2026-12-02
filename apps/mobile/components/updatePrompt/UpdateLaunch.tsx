// The one-time "2.0 is out" screen: the green morphs from its aerial photo
// into the 2.0 drawing. Dismissible; never shown again after it closes.
import { useState } from 'react'
import { Image, Modal, ScrollView, StatusBar, Text, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { PaperSurface } from '../paper/Paper'
import { FONT_CAP, P } from '../paper/tokens'
import { TYPE } from '../../lib/typography'
import { FadeIn, QuietLink, UpdateKey } from './shared'
import { MorphGreen } from './MorphGreen'
import { HERO, heroGreen } from './heroGreen'

const SLOPE_KEY = require('../../assets/update-prompt/slope-key.png')

const Body = ({ children, style }: { children: React.ReactNode; style?: object }) => (
  <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.inkDim, fontSize: 15, lineHeight: 22 }, style]}>{children}</Text>
)

export function UpdateLaunch({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <StatusBar barStyle="dark-content" />
      {visible && <Launch onClose={onClose} />}
    </Modal>
  )
}

function Launch({ onClose }: { onClose: () => void }) {
  const ins = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const w = width - 36
  // When the finished drawing is in: the words under it fade up then.
  const [settle, setSettle] = useState<number | null>(null)
  const pinLine = heroGreen()?.pinLine ?? null
  return (
    <PaperSurface style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ paddingTop: ins.top + 28, paddingBottom: ins.bottom + 14, paddingHorizontal: 18 }}>
        <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 36, lineHeight: 40 }]}>
          See the slope{'\n'}before you putt.
        </Text>
        <View style={{ marginTop: 14, marginHorizontal: -18 }}>
          <MorphGreen width={width} height={Math.round(w * 0.8)} onSettle={setSettle} />
        </View>
        <FadeIn delay={settle}>
          <Image source={SLOPE_KEY} style={{ width: w, height: (w * 52) / 958, marginTop: 6 }} accessibilityLabel="Slope key, flat to steep" />
          {pinLine ? (
            <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.serif, { color: P.ink, fontSize: 20, lineHeight: 26, marginTop: 16 }]}>{pinLine}</Text>
          ) : null}
          <Body style={{ marginTop: 2 }}>
            Hole {HERO.hole}, {HERO.course}. Slope and height from public lidar, for greens across most of the US and in NSW, ACT, Tasmania and South Australia. More greens added all the time.
          </Body>
        </FadeIn>
        <View style={{ borderTopWidth: 1, borderColor: P.line, marginTop: 16, paddingTop: 12 }}>
          <Body>Also new: greenside bunkers and live wind on the map. During a round the screen dims, and wakes when you raise or tap it.</Body>
        </View>
        <View style={{ paddingTop: 14 }}>
          <UpdateKey />
          <QuietLink label="Not now" onPress={onClose} style={{ marginTop: 6 }} />
          <Text maxFontSizeMultiplier={FONT_CAP} style={[TYPE.body, { color: P.ink45, fontSize: 12, textAlign: 'center' }]}>
            Free, like every version before it.
          </Text>
        </View>
      </ScrollView>
    </PaperSurface>
  )
}

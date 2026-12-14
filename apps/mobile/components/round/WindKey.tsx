// The wind on the live map (#462): a quiet glass key like the map's others.
// A small dial: the arrow points where the wind blows on the map as it's
// turned, and a red N rides the rim where north is, so a turned map can't
// mislead. The speed and gusts beside it. A measurement, never advice
// ("plays like" is not ours to say). Open-Meteo's terms ask for its credit.
import { Text, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { windArrowDeg, windGustText, windSpeedText, type DistanceUnit, type WindHour } from '@oga/core'
import { TYPE } from '../../lib/typography'
import { MAP_FONT_CAP, MAP_KEY, P, R } from '../paper/tokens'

const RING = 28
const CHIP = 11
const BOX = RING + CHIP // room for the N to ride the rim inside the glass

export function WindKey({ wind, heading, unit }: { wind: WindHour; heading: number; unit: DistanceUnit }) {
  const speed = windSpeedText(wind.speedKmh, unit)
  const gust = windGustText(wind, unit)
  const north = (-heading * Math.PI) / 180
  return (
    <View
      pointerEvents="none"
      accessible
      accessibilityLabel={`Wind ${speed}${gust ? `, gusts ${gust}` : ''}. Weather data by Open-Meteo.com`}
      style={{ alignItems: 'flex-end' }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 2,
          paddingLeft: 7,
          paddingRight: 1,
          borderRadius: R,
          backgroundColor: MAP_KEY.face,
          borderWidth: 0.75,
          borderColor: MAP_KEY.edge,
        }}
      >
        <View>
          <Text maxFontSizeMultiplier={MAP_FONT_CAP} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} style={[TYPE.bodyBold, { fontSize: 12, color: P.ink }]}>{speed}</Text>
          {gust && <Text maxFontSizeMultiplier={MAP_FONT_CAP} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} style={[TYPE.body, { fontSize: 10, color: P.inkDim }]}>gusts {gust.split(' ')[0]}</Text>}
        </View>
        <View style={{ width: BOX, height: BOX, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: RING, height: RING, borderRadius: RING / 2, borderWidth: 0.75, borderColor: P.inkDim, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ transform: [{ rotate: `${windArrowDeg(wind.fromDeg, heading)}deg` }] }}>
              <MaterialCommunityIcons name="arrow-up" size={16} color={P.ink} />
            </View>
          </View>
          <View
            style={{
              position: 'absolute',
              left: BOX / 2 + (RING / 2) * Math.sin(north) - CHIP / 2,
              top: BOX / 2 - (RING / 2) * Math.cos(north) - CHIP / 2,
              width: CHIP,
              height: CHIP,
              borderRadius: CHIP / 2,
              backgroundColor: P.neg,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text allowFontScaling={false} style={[TYPE.bodyBold, { fontSize: 7, lineHeight: 8, color: P.raised }]}>N</Text>
          </View>
        </View>
      </View>
      {/* Open-Meteo's wording, folded to the chip's width */}
      <Text maxFontSizeMultiplier={MAP_FONT_CAP} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.85} style={[TYPE.body, { fontSize: 8.5, textAlign: 'right', color: '#F2EEE5', marginTop: 2, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 2 }]}>
        {'Weather data by\nOpen-Meteo.com'}
      </Text>
    </View>
  )
}

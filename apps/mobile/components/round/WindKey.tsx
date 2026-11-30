// The wind on the live map (#462): a quiet glass key like the map's others,
// an arrow pointing where the wind blows on the map as it's turned, the speed
// and gusts. A measurement, never advice ("plays like" is not ours to say).
// Open-Meteo's terms ask for its credit next to the readout.
import { Text, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { windArrowDeg, windSpeedText, type DistanceUnit, type WindHour } from '@oga/core'
import { TYPE } from '../../lib/typography'
import { MAP_KEY, P, R } from '../paper/tokens'

export function WindKey({ wind, heading, unit }: { wind: WindHour; heading: number; unit: DistanceUnit }) {
  const speed = windSpeedText(wind.speedKmh, unit)
  const gust = wind.gustKmh != null && wind.gustKmh > wind.speedKmh + 3 ? windSpeedText(wind.gustKmh, unit) : null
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
          gap: 6,
          paddingHorizontal: 9,
          paddingVertical: 5,
          borderRadius: R,
          backgroundColor: MAP_KEY.face,
          borderWidth: 0.75,
          borderColor: MAP_KEY.edge,
        }}
      >
        <View style={{ transform: [{ rotate: `${windArrowDeg(wind.fromDeg, heading)}deg` }] }}>
          <MaterialCommunityIcons name="arrow-up" size={18} color={P.ink} />
        </View>
        <View>
          <Text style={[TYPE.bodyBold, { fontSize: 13, color: P.ink }]}>{speed}</Text>
          {gust && <Text style={[TYPE.body, { fontSize: 10.5, color: P.inkDim }]}>gusts {gust}</Text>}
        </View>
      </View>
      <Text style={[TYPE.body, { fontSize: 8.5, color: '#F2EEE5', marginTop: 2, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 2 }]}>
        Weather data by Open-Meteo.com
      </Text>
    </View>
  )
}

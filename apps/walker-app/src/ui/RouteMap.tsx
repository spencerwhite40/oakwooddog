import { StyleSheet, View } from 'react-native'
import MapView, { Marker, Polyline } from 'react-native-maps'
import { boundsOf, parsePolyline, type LatLng } from '@opc/core'
import { colors, round, strokes } from './theme'
import { aspectRatios } from '@opc/design-tokens/native'

/** The house and a loop (W-06 route choice). The route line uses the route stroke and the accent color. */
export function RouteMap({ home, polyline, label }: { home: LatLng; polyline: string | null; label: string }) {
  const pts = parsePolyline(polyline)
  const b = boundsOf(pts.length ? pts : [home])
  const region = b ? { latitude: b.center.lat, longitude: b.center.lng, latitudeDelta: Math.max(b.latDelta * 1.4, 0.008), longitudeDelta: Math.max(b.lngDelta * 1.4, 0.008) } : undefined
  return (
    <View style={s.wrap} accessible accessibilityLabel={label}>
      <MapView style={s.map} region={region} pitchEnabled={false} rotateEnabled={false} toolbarEnabled={false}>
        <Marker coordinate={{ latitude: home.lat, longitude: home.lng }} title="The house" />
        {pts.length > 1 ? <Polyline coordinates={pts.map((p) => ({ latitude: p.lat, longitude: p.lng }))} strokeColor={colors.accent} strokeWidth={strokes.route} /> : null}
      </MapView>
    </View>
  )
}

const s = StyleSheet.create({
  wrap: { overflow: 'hidden', borderWidth: strokes.rule, borderColor: colors.borderDefault, ...round.card },
  map: { width: '100%', aspectRatio: aspectRatios.photo },
})

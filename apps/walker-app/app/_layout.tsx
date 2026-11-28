import { useEffect } from 'react'
import { Stack } from 'expo-router/stack'
import { router } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { useFonts } from 'expo-font'
import * as Notifications from 'expo-notifications'
import { Jost_400Regular, Jost_500Medium, Jost_700Bold } from '@expo-google-fonts/jost'
import {
  CormorantGaramond_400Regular,
  CormorantGaramond_500Medium,
  CormorantGaramond_600SemiBold,
  CormorantGaramond_700Bold,
} from '@expo-google-fonts/cormorant-garamond'
import { PinyonScript_400Regular } from '@expo-google-fonts/pinyon-script'
import { fontFamilies } from '@opc/design-tokens/native'
import { AppProvider } from '@/state/app'
import { shiftFromNotification } from '@/native/push'
import { Loading } from '@/ui/kit'
import { colors, typography } from '@/ui/theme'

// The bundled fonts under the names the type tokens use.
const FONTS = {
  [fontFamilies.sans['400']]: Jost_400Regular,
  [fontFamilies.sans['500']]: Jost_500Medium,
  [fontFamilies.sans['700']]: Jost_700Bold,
  [fontFamilies.serif['400']]: CormorantGaramond_400Regular,
  [fontFamilies.serif['500']]: CormorantGaramond_500Medium,
  [fontFamilies.serif['600']]: CormorantGaramond_600SemiBold,
  [fontFamilies.serif['700']]: CormorantGaramond_700Bold,
  [fontFamilies.script['400']]: PinyonScript_400Regular,
}

function NotificationLinks() {
  const last = Notifications.useLastNotificationResponse()
  useEffect(() => {
    const id = shiftFromNotification(last)
    if (id) router.push(`/shift/${id}`)
  }, [last])
  return null
}

export default function RootLayout() {
  const [loaded] = useFonts(FONTS)
  if (!loaded) return <Loading label="Starting" />
  return (
    <SafeAreaProvider>
      <AppProvider>
        <StatusBar style="dark" />
        <NotificationLinks />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.bgPage },
            headerTintColor: colors.textPrimary,
            headerTitleStyle: { fontFamily: typography.heading.fontFamily },
            contentStyle: { backgroundColor: colors.bgPage },
            headerBackTitle: 'Back',
          }}
        >
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="sign-in" options={{ headerShown: false }} />
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="onboarding" options={{ title: 'Getting started' }} />
          <Stack.Screen name="shift/[id]" options={{ title: 'Walk' }} />
          <Stack.Screen name="active/[id]" options={{ title: 'Active walk', gestureEnabled: false }} />
          <Stack.Screen name="wrapup/[id]" options={{ title: 'Drop-off' }} />
          <Stack.Screen name="pay/[id]" options={{ title: 'Pay for this walk' }} />
          <Stack.Screen name="report" options={{ title: 'Report a problem', presentation: 'modal' }} />
          <Stack.Screen name="permissions/location" options={{ title: 'Location' }} />
          <Stack.Screen name="permissions/camera" options={{ title: 'Camera' }} />
          <Stack.Screen name="demo" options={{ title: 'Demo mode' }} />
        </Stack>
      </AppProvider>
    </SafeAreaProvider>
  )
}

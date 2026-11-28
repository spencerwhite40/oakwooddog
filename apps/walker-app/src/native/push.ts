import { Platform } from 'react-native'
import Constants from 'expo-constants'
import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'
import type { WalkerApi } from '@/lib/api'

/**
 * WP-4.2 push. The phone asks Expo for its push token and registers it with the server, which sends
 * through its push adapter (a fake until EXPO_ACCESS_TOKEN is set). In demo mode nothing is registered.
 */

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldPlaySound: true, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }),
})

export async function registerForPush(api: WalkerApi): Promise<string | null> {
  if (api.mode === 'demo' || !Device.isDevice) return null
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('walks', { name: 'Walks', importance: Notifications.AndroidImportance.HIGH })
  }
  const cur = await Notifications.getPermissionsAsync()
  const status = cur.status === 'granted' ? cur.status : (await Notifications.requestPermissionsAsync()).status
  if (status !== 'granted') return null
  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId
  if (!projectId) return null
  try {
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data
    await api.registerPush(token, Platform.OS === 'ios' ? 'ios' : 'android')
    return token
  } catch {
    return null
  }
}

/** A tapped notification opens the walk it is about. */
export function shiftFromNotification(r: Notifications.NotificationResponse | null | undefined): string | null {
  const d = r?.notification.request.content.data as { shift_id?: unknown; shiftId?: unknown } | undefined
  const id = d?.shiftId ?? d?.shift_id
  return typeof id === 'string' ? id : null
}

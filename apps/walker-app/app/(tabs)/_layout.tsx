import { Redirect } from 'expo-router'
import { Tabs } from 'expo-router/js-tabs'
import { useApp } from '@/state/app'
import { colors, sizes, typography } from '@/ui/theme'

export default function TabsLayout() {
  const { status, me } = useApp()
  const solo = me?.solo ?? false
  if (status === 'signedOut') return <Redirect href="/sign-in" />
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.bgPage },
        headerTintColor: colors.textPrimary,
        headerTitleStyle: { fontFamily: typography.heading.fontFamily },
        tabBarActiveTintColor: colors.textPrimary,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarStyle: { backgroundColor: colors.bgSurface, borderTopColor: colors.borderDefault, minHeight: sizes.tapLg },
        tabBarLabelStyle: { fontFamily: typography.caption.fontFamily },
        tabBarIcon: () => null,
      }}
    >
      <Tabs.Screen name="today" options={{ title: 'Today' }} />
      {/* Solo mode: every walk is assigned to you, so there is no board to browse. */}
      <Tabs.Screen name="board" options={{ title: 'Board', href: solo ? null : undefined }} />
      <Tabs.Screen name="shifts" options={{ title: solo ? 'My walks' : 'My shifts' }} />
      <Tabs.Screen name="earnings" options={{ title: 'Earnings' }} />
      <Tabs.Screen name="more" options={{ title: 'More' }} />
    </Tabs>
  )
}

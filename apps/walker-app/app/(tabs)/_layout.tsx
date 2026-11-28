import { Redirect } from 'expo-router'
import { Tabs } from 'expo-router/js-tabs'
import { useApp } from '@/state/app'
import { colors, sizes, typography } from '@/ui/theme'

export default function TabsLayout() {
  const { status } = useApp()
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
      <Tabs.Screen name="board" options={{ title: 'Board' }} />
      <Tabs.Screen name="shifts" options={{ title: 'My shifts' }} />
      <Tabs.Screen name="earnings" options={{ title: 'Earnings' }} />
      <Tabs.Screen name="more" options={{ title: 'More' }} />
    </Tabs>
  )
}

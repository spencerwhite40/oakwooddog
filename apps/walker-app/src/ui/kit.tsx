import type { ReactNode } from 'react'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { colors, float, round, sizes, space, strokes, typography } from './theme'

/**
 * The app's few building blocks, all on the design tokens. Tap targets are at least 44 px, every field
 * has a visible label that is also its accessibility label, and buttons say what they do.
 */

export function Screen({ children, scroll = true, footer }: { children: ReactNode; scroll?: boolean; footer?: ReactNode }) {
  return (
    <SafeAreaView style={s.screen} edges={['top', 'left', 'right']}>
      {scroll ? <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">{children}</ScrollView> : <View style={[s.body, s.fill]}>{children}</View>}
      {footer ? <View style={s.footer}>{footer}</View> : null}
    </SafeAreaView>
  )
}

export const Title = ({ children }: { children: ReactNode }) => (
  <Text style={s.title} accessibilityRole="header">
    {children}
  </Text>
)
export const Heading = ({ children }: { children: ReactNode }) => (
  <Text style={s.heading} accessibilityRole="header">
    {children}
  </Text>
)
export const Body = ({ children, muted }: { children: ReactNode; muted?: boolean }) => <Text style={[s.text, muted && s.muted]}>{children}</Text>
export const Small = ({ children }: { children: ReactNode }) => <Text style={s.small}>{children}</Text>
export const Label = ({ children }: { children: ReactNode }) => <Text style={s.label}>{children}</Text>
export const Price = ({ children }: { children: ReactNode }) => <Text style={s.price}>{children}</Text>

type BtnKind = 'primary' | 'secondary' | 'danger' | 'quiet'

export function Button({
  label,
  onPress,
  kind = 'primary',
  disabled,
  busy,
  big,
  hint,
}: {
  label: string
  onPress: () => void
  kind?: BtnKind
  disabled?: boolean
  busy?: boolean
  big?: boolean
  hint?: string
}) {
  const off = disabled || busy
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      style={({ pressed }) => [s.btn, big && s.btnBig, s[kind], off && s.off, pressed && !off && s.pressed]}
    >
      {busy ? <ActivityIndicator color={kind === 'primary' || kind === 'danger' ? colors.textInverse : colors.textPrimary} /> : <Text style={[s.btnText, (kind === 'primary' || kind === 'danger') && s.btnTextInverse]}>{label}</Text>}
    </Pressable>
  )
}

export function Card({ children, onPress, label, style }: { children: ReactNode; onPress?: () => void; label?: string; style?: ViewStyle }) {
  if (!onPress) return <View style={[s.card, style]}>{children}</View>
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [s.card, style, pressed && s.pressed]}>
      {children}
    </Pressable>
  )
}

export function Field({ label, error, help, ...rest }: TextInputProps & { label: string; error?: string | null; help?: string }) {
  return (
    <View style={s.field}>
      <Text style={s.fieldLabel}>{label}</Text>
      <TextInput
        {...rest}
        accessibilityLabel={label}
        accessibilityHint={help}
        placeholderTextColor={colors.textSecondary}
        style={[s.input, rest.multiline && s.inputMulti, error ? s.inputError : null]}
      />
      {help && !error ? <Text style={s.small}>{help}</Text> : null}
      {error ? (
        <Text style={s.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  )
}

export function Banner({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warning' | 'danger' | 'success' }) {
  const bg = { info: colors.accentTint, warning: colors.warningTint, danger: colors.dangerTint, success: colors.successTint }[tone]
  return (
    <View style={[s.banner, { backgroundColor: bg }]} accessibilityRole="alert">
      <Text style={s.text}>{children}</Text>
    </View>
  )
}

export function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={label} style={[s.chip, on && s.chipOn]}>
      <Text style={[s.small, on && s.chipTextOn]}>{label}</Text>
    </Pressable>
  )
}

export function Row({ children, gap = space.sm }: { children: ReactNode; gap?: number }) {
  return <View style={[s.row, { gap }]}>{children}</View>
}

export function Stack({ children, gap = space.md }: { children: ReactNode; gap?: number }) {
  return <View style={{ gap }}>{children}</View>
}

export function Rule() {
  return <View style={s.rule} />
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <View style={s.center} accessibilityLabel={label}>
      <ActivityIndicator color={colors.textPrimary} />
    </View>
  )
}

export function Stars({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  return (
    <View style={s.row} accessibilityRole="adjustable" accessibilityLabel={`${label}: ${value} of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Pressable key={n} onPress={() => onChange(n)} accessibilityRole="button" accessibilityLabel={`${n} star${n === 1 ? '' : 's'}`} style={s.star}>
          <Text style={[s.heading, { color: n <= value ? colors.accent : colors.borderDefault }]}>★</Text>
        </Pressable>
      ))}
    </View>
  )
}

/** The five walk stages (W-06), as a row of steps. */
export function Steps({ index, total, label }: { index: number; total: number; label: string }) {
  return (
    <View accessibilityLabel={`Step ${index} of ${total}: ${label}`}>
      <View style={s.row}>
        {Array.from({ length: total }, (_, i) => (
          <View key={i} style={[s.step, i < index ? s.stepOn : null]} />
        ))}
      </View>
      <Text style={s.label}>{`Step ${index} of ${total}: ${label}`}</Text>
    </View>
  )
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bgPage },
  fill: { flex: 1 },
  body: { padding: space.md, gap: space.md },
  footer: { padding: space.md, borderTopWidth: strokes.rule, borderTopColor: colors.borderDefault, backgroundColor: colors.bgSurface, gap: space.sm },
  title: { ...typography.title, color: colors.textPrimary },
  heading: { ...typography.heading, color: colors.textPrimary },
  text: { ...typography.body, color: colors.textPrimary },
  muted: { color: colors.textSecondary },
  small: { ...typography.secondary, color: colors.textSecondary },
  label: { ...typography.label, color: colors.textSecondary },
  price: { ...typography.price, color: colors.textPrimary },
  btn: { minHeight: sizes.tap, paddingHorizontal: space.md, alignItems: 'center', justifyContent: 'center', borderWidth: strokes.rule, ...round.control },
  btnBig: { minHeight: sizes.tapLg },
  primary: { backgroundColor: colors.actionPrimary, borderColor: colors.actionPrimary },
  secondary: { backgroundColor: colors.bgSurface, borderColor: colors.borderControl },
  danger: { backgroundColor: colors.actionDanger, borderColor: colors.actionDanger },
  quiet: { backgroundColor: colors.bgPage, borderColor: colors.bgPage },
  off: { opacity: 0.5 },
  pressed: { opacity: 0.85 },
  btnText: { ...typography.button, color: colors.textPrimary },
  btnTextInverse: { color: colors.textInverse },
  card: { backgroundColor: colors.bgSurface, padding: space.md, gap: space.sm, borderWidth: strokes.rule, borderColor: colors.borderDefault, ...round.card, ...float },
  field: { gap: space.xs },
  fieldLabel: { ...typography.secondary, color: colors.textPrimary },
  input: {
    ...typography.body,
    minHeight: sizes.tap,
    color: colors.textPrimary,
    backgroundColor: colors.bgSurface,
    borderWidth: strokes.rule,
    borderColor: colors.borderControl,
    paddingHorizontal: space.sm,
    ...round.control,
  },
  inputMulti: { minHeight: sizes.tapLg * 2, paddingTop: space.sm, textAlignVertical: 'top' },
  inputError: { borderColor: colors.actionDanger },
  error: { ...typography.secondary, color: colors.actionDanger },
  banner: { padding: space.md, ...round.control },
  chip: { minHeight: sizes.tap, paddingHorizontal: space.md, justifyContent: 'center', borderWidth: strokes.rule, borderColor: colors.borderControl, backgroundColor: colors.bgSurface, ...round.full },
  chipOn: { backgroundColor: colors.actionPrimary, borderColor: colors.actionPrimary },
  chipTextOn: { color: colors.textInverse },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  rule: { height: strokes.rule, backgroundColor: colors.borderDefault },
  center: { padding: space.xl, alignItems: 'center' },
  star: { minWidth: sizes.tap, minHeight: sizes.tap, alignItems: 'center', justifyContent: 'center' },
  step: { flex: 1, height: space.xs, backgroundColor: colors.borderDefault, ...round.full },
  stepOn: { backgroundColor: colors.accent },
})

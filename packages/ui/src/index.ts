/**
 * @opc/ui: web components of the Oakwood Pet Care design system (docs/design-system.md).
 * Styles: import '@opc/ui/styles.css' once in the app (Tailwind v4 + the token theme + fonts).
 */
export { cx, focusRing, focusRingInverse } from './lib/styles'

export { Icon, type IconProps } from './components/Icon'
export { Button, buttonClasses, type ButtonProps, type ButtonVariant, type ButtonSize } from './components/Button'
export { IconButton, type IconButtonProps } from './components/IconButton'
export { Link, linkClasses, type LinkProps, type LinkTone } from './components/Link'

export { FormField, FieldError, FieldHelp, useFieldIds, describedBy, type FormFieldProps, type FieldControlProps } from './components/FormField'
export { TextField, TextArea, type TextFieldProps, type TextAreaProps } from './components/TextField'
export { Select, type SelectProps, type SelectOption } from './components/Select'
export { Checkbox, RadioGroup, Switch, Toggle, type CheckboxProps, type RadioGroupProps, type RadioOption, type SwitchProps } from './components/Choice'
export { DatePicker, TimePicker, DateTimePicker, type DatePickerProps, type TimePickerProps, type TimeSlot, type DateTimePickerProps } from './components/DateTime'

export { Card, PhotoCard, cardClasses, type CardProps, type CardVariant, type PhotoCardProps } from './components/Card'
export { Badge, StatusBadge, Chip, statusMeta, type BadgeProps, type BadgeTone, type StatusBadgeProps, type WalkStatus, type ChipProps } from './components/Badge'
export { Banner, Alert, Toast, ToastRegion, ToastProvider, useToast, TOAST_MS, type BannerProps, type ToastProps, type MessageTone } from './components/Feedback'
export { Modal, BottomSheet, Dialog, Sheet, type DialogProps } from './components/Dialog'
export { Tabs, Stepper, ProgressBar, stepState, type TabsProps, type TabItem, type StepperProps, type StepState, type ProgressBarProps } from './components/Navigation'
export { Avatar, EmptyState, Money, PriceLine, Receipt, RatingStars, initials, type AvatarProps, type EmptyStateProps, type MoneyProps, type PriceLineProps, type PriceLineVariant, type RatingStarsProps } from './components/Display'
export { Skeleton, SkeletonText, type SkeletonProps } from './components/Skeleton'
export { Table, sortRows, type TableProps, type TableColumn, type TableSort, type SortDirection } from './components/Table'
export {
  Monogram,
  GoldRule,
  Brand,
  TopBar,
  TopBarLink,
  BottomNav,
  BOTTOM_NAV_MAX,
  Footer,
  FooterColumn,
  MapFrame,
  type MonogramProps,
  type TopBarProps,
  type BottomNavProps,
  type BottomNavItem,
  type FooterProps,
  type MapFrameProps,
  type MapState,
} from './components/Chrome'

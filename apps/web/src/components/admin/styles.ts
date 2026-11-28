import { cx, focusRing } from '@opc/ui'

/** Matches the @opc/ui text field look for native inputs the kit has no wrapper for, such as datetime-local. */
export const DATETIME = cx(
  'block w-full min-h-tap rounded-control border border-control bg-surface px-md py-sm text-body text-primary aria-invalid:border-danger aria-invalid:border-2',
  focusRing,
)

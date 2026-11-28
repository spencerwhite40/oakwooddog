import { clsx, type ClassValue } from 'clsx'

export function cx(...v: ClassValue[]): string {
  return clsx(v)
}

/**
 * Focus ring: 2 px navy outline, 2 px offset (design system, Focus). `data-focus` forces the
 * look so the gallery can show the focus state without a real keyboard focus.
 */
export const focusRing =
  'outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus data-focus:outline-2 data-focus:outline-offset-2 data-focus:outline-focus'

/** Focus ring for controls that sit on navy, where a navy ring is invisible. */
export const focusRingInverse =
  'outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-inverse data-focus:outline-2 data-focus:outline-offset-2 data-focus:outline-focus-inverse'

/** State changes animate at 150 ms ease-out; the reduced-motion rule in styles.css makes them instant. */
export const stateTransition = 'transition-colors duration-state ease-out'

/** Hide visually, keep for screen readers. */
export const srOnly = 'sr-only'

/** Shared look of text inputs, selects and text areas. */
export const controlBase =
  'block w-full min-h-tap rounded-control border border-control bg-surface px-md py-sm text-body text-primary placeholder:text-secondary disabled:cursor-not-allowed disabled:bg-page disabled:text-secondary aria-invalid:border-danger aria-invalid:border-2'

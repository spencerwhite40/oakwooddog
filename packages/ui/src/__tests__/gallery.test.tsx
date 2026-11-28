import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test } from 'vitest'
import * as ui from '../index'
import { Gallery } from '../gallery'

/** Exports that are not components shown on their own: providers, aliases and building blocks. */
const NOT_IN_GALLERY = new Set([
  'ToastProvider', // wraps the whole gallery
  'ToastRegion', // rendered by ToastProvider
  'Dialog', // alias of Modal
  'Sheet', // alias of BottomSheet
  'Toggle', // alias of Switch
  'Brand', // part of TopBar
  'TopBarLink', // part of TopBar
  'FooterColumn', // part of Footer
  'FieldError', // part of FormField
  'FieldHelp', // part of FormField
  'SkeletonText', // shown in the Skeleton section
])

const componentExports = Object.entries(ui)
  .filter(([name, v]) => /^[A-Z][a-z]/.test(name) && (typeof v === 'function' || (typeof v === 'object' && v !== null && '$$typeof' in v)))
  .map(([name]) => name)
  .filter((n) => !NOT_IN_GALLERY.has(n))

describe('Gallery', () => {
  test('renders without errors', () => {
    render(<Gallery />)
    expect(screen.getByRole('heading', { level: 1, name: 'Design system gallery' })).toBeInTheDocument()
  })

  test('has a section for every exported component', () => {
    const { container } = render(<Gallery />)
    const shown = new Set(Array.from(container.querySelectorAll('[data-component]')).map((el) => el.getAttribute('data-component')))
    const missing = componentExports.filter((n) => !shown.has(n))
    expect(componentExports.length).toBeGreaterThan(35)
    expect(missing).toEqual([])
  })

  test('shows every Button state', () => {
    const { container } = render(<Gallery />)
    const section = container.querySelector('[data-component="Button"]') as HTMLElement
    for (const label of ['default', 'hover', 'pressed', 'focus', 'disabled', 'loading']) {
      expect(within(section).getAllByText(new RegExp(label)).length).toBeGreaterThan(0)
    }
    expect(section.querySelectorAll('[data-hover]').length).toBe(4)
    expect(section.querySelectorAll('[aria-busy="true"]').length).toBe(4)
  })

  test('every walk status appears', () => {
    const { container } = render(<Gallery />)
    const section = container.querySelector('[data-component="StatusBadge"]') as HTMLElement
    for (const s of Object.values(ui.statusMeta)) expect(within(section).getByText(s.label)).toBeInTheDocument()
  })

  test.each(['modal', 'modal-loading', 'sheet'] as const)('can open the %s state for screenshots', (d) => {
    render(<Gallery openDialog={d} />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  test('the toast demo shows a toast', async () => {
    render(<Gallery />)
    await userEvent.click(screen.getByRole('button', { name: 'Show a toast' }))
    expect(screen.getAllByText("Biscuit's walk is booked for Tuesday at 4:30.").length).toBeGreaterThan(1)
  })

  test('every image has alt text and every form control has a name', () => {
    const { container } = render(<Gallery />)
    for (const img of Array.from(container.querySelectorAll('img'))) expect(img.getAttribute('alt')).toBeTruthy()
    for (const el of screen.getAllByRole('textbox')) expect(el).toHaveAccessibleName()
    for (const el of screen.getAllByRole('checkbox')) expect(el).toHaveAccessibleName()
    for (const el of screen.getAllByRole('button')) expect(el).toHaveAccessibleName()
  })
})

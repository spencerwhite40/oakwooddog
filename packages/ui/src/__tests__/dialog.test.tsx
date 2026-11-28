import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { BottomSheet, Button, Modal } from '../index'

function Harness({ dismissible = true, loading = false, Comp = Modal }: { dismissible?: boolean; loading?: boolean; Comp?: typeof Modal }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button onClick={() => setOpen(true)}>Cancel walk</Button>
      <Comp
        open={open}
        onClose={() => setOpen(false)}
        title="Cancel this walk?"
        description="You'll get a $14 credit."
        dismissible={dismissible}
        loading={loading}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Keep walk
            </Button>
            <Button variant="danger">Cancel walk now</Button>
          </>
        }
      >
        <p>Body</p>
      </Comp>
    </>
  )
}

describe.each([
  ['Modal', Modal],
  ['BottomSheet', BottomSheet],
] as const)('%s', (_name, Comp) => {
  test('closed renders nothing; open is a labeled modal dialog', async () => {
    render(<Harness Comp={Comp} />)
    expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel walk' }))
    const dialog = screen.getByRole('dialog', { name: 'Cancel this walk?' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAccessibleDescription("You'll get a $14 credit.")
  })

  test('moves focus in, traps Tab and Shift+Tab, and returns focus on close', async () => {
    render(<Harness Comp={Comp} />)
    const opener = screen.getByRole('button', { name: 'Cancel walk' })
    await userEvent.click(opener)
    const close = screen.getByRole('button', { name: 'Close' })
    const keep = screen.getByRole('button', { name: 'Keep walk' })
    const last = screen.getByRole('button', { name: 'Cancel walk now' })
    expect(close).toHaveFocus()
    await userEvent.tab()
    expect(keep).toHaveFocus()
    await userEvent.tab()
    expect(last).toHaveFocus()
    await userEvent.tab()
    expect(close).toHaveFocus()
    await userEvent.tab({ shift: true })
    expect(last).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(opener).toHaveFocus()
  })

  test('Escape closes; the close button closes', async () => {
    render(<Harness Comp={Comp} />)
    await userEvent.click(screen.getByRole('button', { name: 'Cancel walk' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel walk' }))
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test('backdrop closes only when dismissible', async () => {
    const { unmount } = render(<Harness Comp={Comp} />)
    await userEvent.click(screen.getByRole('button', { name: 'Cancel walk' }))
    await userEvent.click(screen.getByTestId('dialog-backdrop'))
    expect(screen.queryByRole('dialog')).toBeNull()
    unmount()
    render(<Harness Comp={Comp} dismissible={false} />)
    await userEvent.click(screen.getByRole('button', { name: 'Cancel walk' }))
    await userEvent.click(screen.getByTestId('dialog-backdrop'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  test('loading marks the dialog busy and hides the body', async () => {
    render(<Harness Comp={Comp} loading />)
    await userEvent.click(screen.getByRole('button', { name: 'Cancel walk' }))
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByText('Body')).toBeNull()
  })
})

test('locks page scroll while open and restores it', async () => {
  const onClose = vi.fn()
  const { rerender } = render(
    <Modal open onClose={onClose} title="Hi">
      x
    </Modal>,
  )
  expect(document.body.style.overflow).toBe('hidden')
  rerender(
    <Modal open={false} onClose={onClose} title="Hi">
      x
    </Modal>,
  )
  expect(document.body.style.overflow).toBe('')
})

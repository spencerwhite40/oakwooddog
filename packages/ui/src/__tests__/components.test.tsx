import { useState } from 'react'
import { render, screen, within, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { Inbox, Plus, House, User } from 'lucide-react'
import {
  Avatar,
  Badge,
  Banner,
  BottomNav,
  Button,
  Card,
  Checkbox,
  Chip,
  DatePicker,
  EmptyState,
  Footer,
  FormField,
  IconButton,
  Link,
  MapFrame,
  Money,
  Monogram,
  PhotoCard,
  PriceLine,
  ProgressBar,
  RadioGroup,
  RatingStars,
  Receipt,
  Select,
  Skeleton,
  StatusBadge,
  Stepper,
  Switch,
  Table,
  Tabs,
  TextArea,
  TextField,
  TimePicker,
  Toast,
  ToastProvider,
  TopBar,
  initials,
  sortRows,
  statusMeta,
  useToast,
  type TableSort,
  type WalkStatus,
} from '../index'

describe('Button', () => {
  test('renders a native button with its label, type=button by default', () => {
    render(<Button>Book a walk</Button>)
    const b = screen.getByRole('button', { name: 'Book a walk' })
    expect(b).toHaveAttribute('type', 'button')
    expect(b.className).toContain('bg-action-primary')
  })

  test('fires onClick', async () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Pay and book</Button>)
    await userEvent.click(screen.getByRole('button', { name: 'Pay and book' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  test('disabled does not fire', async () => {
    const onClick = vi.fn()
    render(
      <Button disabled onClick={onClick}>
        Pay
      </Button>,
    )
    const b = screen.getByRole('button', { name: 'Pay' })
    expect(b).toBeDisabled()
    await userEvent.click(b)
    expect(onClick).not.toHaveBeenCalled()
  })

  test('loading keeps the label, is busy, and ignores presses', async () => {
    const onClick = vi.fn()
    render(
      <Button loading onClick={onClick}>
        Pay
      </Button>,
    )
    const b = screen.getByRole('button', { name: /Pay/ })
    expect(b).toHaveAttribute('aria-busy', 'true')
    expect(b).toHaveAttribute('aria-disabled', 'true')
    expect(b).toHaveTextContent('Working')
    await userEvent.click(b)
    expect(onClick).not.toHaveBeenCalled()
  })

  test.each(['primary', 'secondary', 'ghost', 'danger'] as const)('variant %s and size lg render', (v) => {
    render(
      <Button variant={v} size="lg">
        Go
      </Button>,
    )
    expect(screen.getByRole('button', { name: 'Go' }).className).toContain('min-h-tap-lg')
  })

  test('keyboard activation with Enter and Space', async () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Go</Button>)
    screen.getByRole('button').focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard(' ')
    expect(onClick).toHaveBeenCalledTimes(2)
  })
})

describe('IconButton and Link', () => {
  test('IconButton requires and exposes a label', async () => {
    const onClick = vi.fn()
    render(<IconButton icon={Plus} label="Add a dog" onClick={onClick} />)
    const b = screen.getByRole('button', { name: 'Add a dog' })
    await userEvent.click(b)
    expect(onClick).toHaveBeenCalled()
    expect(b.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  test('IconButton disabled', () => {
    render(<IconButton icon={Plus} label="Add" disabled />)
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled()
  })

  test('Link external opens a new tab safely and says so', () => {
    render(
      <Link href="https://example.com" external>
        Rate sheet
      </Link>,
    )
    const a = screen.getByRole('link', { name: /Rate sheet/ })
    expect(a).toHaveAttribute('target', '_blank')
    expect(a).toHaveAttribute('rel', 'noopener noreferrer')
    expect(a).toHaveTextContent('opens in a new tab')
  })
})

describe('form fields', () => {
  test('TextField wires label, help and error; error sets aria-invalid', () => {
    render(<TextField label="Email" help="We send receipts here." error="Enter a full email address." required />)
    const input = screen.getByLabelText(/Email/)
    expect(input.tagName).toBe('INPUT')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toBeRequired()
    expect(input).toHaveAccessibleDescription('We send receipts here. Enter a full email address.')
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a full email address.')
  })

  test('TextField without error is valid and accepts typing', async () => {
    render(<TextField label="Dog's name" />)
    const input = screen.getByLabelText("Dog's name")
    expect(input).not.toHaveAttribute('aria-invalid')
    await userEvent.type(input, 'Biscuit')
    expect(input).toHaveValue('Biscuit')
  })

  test('TextField disabled', () => {
    render(<TextField label="Street" disabled />)
    expect(screen.getByLabelText('Street')).toBeDisabled()
  })

  test('TextArea wires label and error', () => {
    render(<TextArea label="Notes" error="Too long." />)
    const ta = screen.getByLabelText('Notes')
    expect(ta.tagName).toBe('TEXTAREA')
    expect(ta).toHaveAttribute('aria-invalid', 'true')
    expect(ta).toHaveAccessibleDescription('Too long.')
  })

  test('Select wires label, options and error', async () => {
    const onChange = vi.fn()
    render(
      <Select
        label="Service"
        placeholder="Choose one"
        error="Choose a service."
        onChange={(e) => onChange(e.target.value)}
        options={[
          { value: 'walk30', label: '30-minute walk' },
          { value: 'walk60', label: '60-minute walk' },
        ]}
      />,
    )
    const select = screen.getByLabelText('Service')
    expect(select).toHaveAttribute('aria-invalid', 'true')
    await userEvent.selectOptions(select, 'walk60')
    expect(onChange).toHaveBeenCalledWith('walk60')
  })

  test('FormField hands ids to a custom control', () => {
    render(<FormField label="Gate code" help="Only your walker sees it.">{(p) => <input {...p} />}</FormField>)
    expect(screen.getByLabelText('Gate code')).toHaveAccessibleDescription('Only your walker sees it.')
  })

  test('Checkbox toggles, shows error with aria-invalid', async () => {
    render(<Checkbox label="I agree to the terms" error="Check this box to continue." />)
    const box = screen.getByRole('checkbox', { name: 'I agree to the terms' })
    expect(box).toHaveAttribute('aria-invalid', 'true')
    expect(box).toHaveAccessibleDescription('Check this box to continue.')
    await userEvent.click(screen.getByText('I agree to the terms'))
    expect(box).toBeChecked()
  })

  test('Checkbox disabled', () => {
    render(<Checkbox label="Off" disabled />)
    expect(screen.getByRole('checkbox', { name: 'Off' })).toBeDisabled()
  })

  test('RadioGroup: one choice, fieldset legend names the group, error marks invalid', async () => {
    const onChange = vi.fn()
    render(
      <RadioGroup
        legend="Refund as"
        name="r"
        defaultValue="credit"
        onChange={onChange}
        error="Choose one."
        options={[
          { value: 'credit', label: 'Credit' },
          { value: 'card', label: 'Card' },
        ]}
      />,
    )
    const group = screen.getByRole('group', { name: 'Refund as' })
    expect(group).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('radio', { name: 'Credit' })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: 'Card' }))
    expect(onChange).toHaveBeenCalledWith('card')
    expect(screen.getByRole('radio', { name: 'Card' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Credit' })).not.toBeChecked()
  })

  test('Switch: role switch, toggles with click and keyboard', async () => {
    const onChange = vi.fn()
    render(<Switch label="Push notifications" onChange={onChange} />)
    const sw = screen.getByRole('switch', { name: 'Push notifications' })
    expect(sw).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(sw)
    expect(sw).toHaveAttribute('aria-checked', 'true')
    sw.focus()
    await userEvent.keyboard(' ')
    expect(sw).toHaveAttribute('aria-checked', 'false')
    expect(onChange).toHaveBeenNthCalledWith(1, true)
    expect(onChange).toHaveBeenNthCalledWith(2, false)
  })

  test('Switch disabled and error', () => {
    render(<Switch label="SMS" disabled error="Add a phone first." />)
    const sw = screen.getByRole('switch', { name: 'SMS' })
    expect(sw).toBeDisabled()
    expect(sw).toHaveAttribute('aria-invalid', 'true')
  })
})

describe('date and time', () => {
  test('DatePicker is a labeled date input limited to bookable dates', async () => {
    const onChange = vi.fn()
    render(<DatePicker label="Day" min="2026-12-01" max="2026-12-31" onChange={onChange} />)
    const input = screen.getByLabelText('Day')
    expect(input).toHaveAttribute('type', 'date')
    expect(input).toHaveAttribute('min', '2026-12-01')
  })

  const slots = [
    { value: '16:00', label: '4:00 PM', available: true },
    { value: '17:00', label: '5:00 PM', available: false, reason: 'No walkers are free at 5:00. Try 5:30.' },
    { value: '17:30', label: '5:30 PM', available: true },
  ]

  function Controlled() {
    const [v, setV] = useState<string | undefined>()
    return <TimePicker label="Start time" slots={slots} value={v} onChange={setV} />
  }

  test('TimePicker selects available times only and explains disabled ones', async () => {
    render(<Controlled />)
    const group = screen.getByRole('radiogroup', { name: 'Start time' })
    await userEvent.click(within(group).getByRole('radio', { name: '4:00 PM' }))
    expect(within(group).getByRole('radio', { name: '4:00 PM' })).toHaveAttribute('aria-checked', 'true')
    const closed = within(group).getByRole('radio', { name: /5:00 PM/ })
    expect(closed).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(closed)
    expect(closed).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText('No walkers are free at 5:00. Try 5:30.')).toBeInTheDocument()
  })

  test('TimePicker arrow keys move focus', async () => {
    render(<Controlled />)
    const first = screen.getByRole('radio', { name: '4:00 PM' })
    first.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: /5:00 PM/ })).toHaveFocus()
  })

  test('TimePicker loading and empty', () => {
    const { rerender } = render(<TimePicker label="Start time" slots={[]} loading />)
    expect(screen.getByText('Loading times')).toBeInTheDocument()
    rerender(<TimePicker label="Start time" slots={[]} />)
    expect(screen.getByText(/No times are open/)).toBeInTheDocument()
  })
})

describe('display', () => {
  test('Card flat and floating', () => {
    render(
      <>
        <Card>Flat</Card>
        <Card variant="floating">Float</Card>
      </>,
    )
    expect(screen.getByText('Flat').className).toContain('border-default')
    expect(screen.getByText('Float').className).toContain('shadow-float')
  })

  test('PhotoCard: alt text, press, loading, unavailable', async () => {
    const onPress = vi.fn()
    const { rerender } = render(<PhotoCard src="x.jpg" alt="Biscuit on Far Hills" title="Biscuit" onPress={onPress} />)
    expect(screen.getByRole('img', { name: 'Biscuit on Far Hills' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Biscuit/ }))
    expect(onPress).toHaveBeenCalled()
    rerender(<PhotoCard alt="Biscuit" title="Biscuit" loading />)
    expect(screen.getByText('Loading')).toBeInTheDocument()
    rerender(<PhotoCard alt="Biscuit" title="Biscuit" onPress={onPress} unavailable />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('No longer available')).toBeInTheDocument()
  })

  test.each(Object.keys(statusMeta) as WalkStatus[])('StatusBadge %s shows an icon and a word', (s) => {
    const { container } = render(<StatusBadge status={s} />)
    expect(container.querySelector('svg')).not.toBeNull()
    expect(container).toHaveTextContent(statusMeta[s].label)
  })

  test('Badge tones keep navy text', () => {
    render(<Badge tone="warning">Hold</Badge>)
    expect(screen.getByText('Hold').className).toContain('text-primary')
  })

  test('Chip toggles aria-pressed', async () => {
    function C() {
      const [on, setOn] = useState(false)
      return (
        <Chip selected={on} onToggle={setOn}>
          Small dogs
        </Chip>
      )
    }
    render(<C />)
    const chip = screen.getByRole('button', { name: 'Small dogs' })
    expect(chip).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(chip)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
  })

  test('Money follows the voice rule', () => {
    render(
      <>
        <Money cents={2800} />
        <Money cents={1250} />
        <Money cents={2800} alwaysCents variant="price" />
      </>,
    )
    expect(screen.getByText('$28')).toBeInTheDocument()
    expect(screen.getByText('$12.50')).toBeInTheDocument()
    expect(screen.getByText('$28.00').className).toContain('font-serif')
  })

  test('PriceLine rows in a Receipt: discounts and credits are negative, total in the Price style', () => {
    render(
      <Receipt>
        <PriceLine label="30-minute walk" cents={2500} />
        <PriceLine label="Credit" cents={1400} variant="credit" note="From a canceled walk" />
        <PriceLine label="Promo" cents={300} variant="discount" />
        <PriceLine label="Total" cents={800} variant="total" />
      </Receipt>,
    )
    const amounts = screen.getAllByRole('definition')
    expect(amounts).toHaveLength(4)
    expect(amounts[0]?.parentElement?.parentElement?.tagName).toBe('DL')
    expect(amounts[1]).toHaveTextContent('credit')
    expect(screen.getByText('-$14')).toBeInTheDocument()
    expect(screen.getByText('-$3')).toBeInTheDocument()
    expect(screen.getByText('$8').className).toContain('text-price')
  })

  test('RatingStars read-only names the value; input is a radio group', async () => {
    const onChange = vi.fn()
    render(
      <>
        <RatingStars value={4.5} count={12} />
        <RatingStars value={3} onChange={onChange} label="Rate Maya" />
      </>,
    )
    expect(screen.getByRole('img', { name: '4.5 out of 5, 12 ratings' })).toBeInTheDocument()
    const group = screen.getByRole('radiogroup', { name: 'Rate Maya' })
    await userEvent.click(within(group).getByRole('radio', { name: '5 stars' }))
    expect(onChange).toHaveBeenCalledWith(5)
    within(group).getByRole('radio', { name: '3 stars' }).focus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(onChange).toHaveBeenLastCalledWith(2)
  })

  test('Avatar image and initials fallback', () => {
    render(
      <>
        <Avatar name="Biscuit" src="b.jpg" />
        <Avatar name="Maya Ortiz" />
      </>,
    )
    expect(screen.getByRole('img', { name: 'Biscuit' }).tagName).toBe('IMG')
    expect(screen.getByRole('img', { name: 'Maya Ortiz' })).toHaveTextContent('MO')
    expect(initials('  sam  ')).toBe('S')
  })

  test('EmptyState has a title and one action', () => {
    render(<EmptyState icon={Inbox} title="No walks yet" body="Book one." action={<Button>Book a walk</Button>} />)
    expect(screen.getByText('No walks yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Book a walk' })).toBeInTheDocument()
  })

  test('Skeleton is hidden from screen readers', () => {
    const { container } = render(<Skeleton className="h-md" />)
    expect(container.firstChild).toHaveAttribute('aria-hidden', 'true')
  })

  test('Monogram is decorative unless labeled', () => {
    const { container, rerender } = render(<Monogram />)
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    rerender(<Monogram label="Oakwood Pet Care" />)
    expect(screen.getByRole('img', { name: 'Oakwood Pet Care' })).toBeInTheDocument()
  })
})

describe('messages', () => {
  test('Banner error is an alert with a retry action and no dismiss', () => {
    const onDismiss = vi.fn()
    render(
      <Banner tone="error" title="Your card was declined." action={<Button>Try another card</Button>} onDismiss={onDismiss}>
        Try another card.
      </Banner>,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Your card was declined.')
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
  })

  test('only info banners can be dismissed', async () => {
    const onDismiss = vi.fn()
    render(
      <Banner tone="info" title="Weather" onDismiss={onDismiss}>
        Rain later.
      </Banner>,
    )
    expect(screen.getByRole('status')).toHaveTextContent('Weather')
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(onDismiss).toHaveBeenCalled()
  })

  test('Toast says its tone in words', () => {
    render(<Toast tone="success">Booked.</Toast>)
    expect(screen.getByText('Booked.')).toHaveTextContent('Done: Booked.')
  })

  test('ToastProvider shows, announces and auto-dismisses', async () => {
    vi.useFakeTimers()
    function Trigger() {
      const t = useToast()
      return <button onClick={() => t.show("Biscuit's walk is booked.", 'success')}>Book</button>
    }
    render(
      <ToastProvider duration={1000}>
        <Trigger />
      </ToastProvider>,
    )
    act(() => screen.getByRole('button', { name: 'Book' }).click())
    const msg = screen.getByText("Biscuit's walk is booked.")
    expect(msg.closest('[aria-live="polite"]')).not.toBeNull()
    act(() => {
      vi.advanceTimersByTime(1001)
    })
    expect(screen.queryByText("Biscuit's walk is booked.")).toBeNull()
    vi.useRealTimers()
  })

  test('useToast outside a provider throws a clear error', () => {
    function Bad() {
      useToast()
      return null
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => render(<Bad />)).toThrow(/ToastProvider/)
    spy.mockRestore()
  })
})

describe('navigation', () => {
  const tabs = [
    { id: 'past', label: 'Past walkers', content: <p>Past list</p> },
    { id: 'blocked', label: 'Blocked', content: <p>Blocked list</p> },
  ]

  test('Tabs: selected tab, panel, arrow keys', async () => {
    render(<Tabs label="My walkers" tabs={tabs} />)
    const list = screen.getByRole('tablist', { name: 'My walkers' })
    const [past, blocked] = within(list).getAllByRole('tab')
    expect(past).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Past list')
    past!.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(blocked).toHaveFocus()
    expect(blocked).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Blocked list')
    await userEvent.keyboard('{Home}')
    expect(past).toHaveFocus()
  })

  test('Stepper marks done, current and upcoming', () => {
    render(<Stepper label="Booking progress" current={1} steps={[{ label: 'Dog' }, { label: 'Time' }, { label: 'Pay' }]} />)
    const items = within(screen.getByRole('navigation', { name: 'Booking progress' })).getAllByRole('listitem')
    expect(items.map((i) => i.getAttribute('data-state'))).toEqual(['done', 'current', 'upcoming'])
    expect(items[1]).toHaveAttribute('aria-current', 'step')
    expect(items[0]).toHaveTextContent('done')
  })

  test('ProgressBar exposes value and complete', () => {
    const { rerender } = render(<ProgressBar label="Dog profile" value={3} max={8} valueText="3 of 8" />)
    const bar = screen.getByRole('progressbar', { name: 'Dog profile' })
    expect(bar).toHaveAttribute('aria-valuenow', '3')
    expect(bar).toHaveAttribute('aria-valuetext', '3 of 8')
    rerender(<ProgressBar label="Dog profile" value={8} max={8} />)
    expect(screen.getByText('Complete')).toBeInTheDocument()
  })

  test('TopBar has a skip link, the brand and the gold rule', () => {
    const { container } = render(<TopBar actions={<Button>Free meet and greet</Button>} />)
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main')
    expect(screen.getByRole('link', { name: /Oakwood Pet Care/ })).toBeInTheDocument()
    expect(container.querySelector('hr.border-accent')).not.toBeNull()
  })

  test('BottomNav marks the current page and refuses more than five items', () => {
    const items = [
      { href: '/app', label: 'Home', icon: House, current: true },
      { href: '/app/account', label: 'Account', icon: User, badge: 2 },
    ]
    render(<BottomNav items={items} />)
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: /Account/ })).toHaveTextContent('2')
    const six = Array.from({ length: 6 }, (_, i) => ({ href: `/${i}`, label: `I${i}`, icon: House }))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => render(<BottomNav items={six} />)).toThrow(/at most 5/)
    spy.mockRestore()
  })

  test('Footer renders its links and legal line', () => {
    render(<Footer legal="Serving Oakwood, Ohio.">x</Footer>)
    expect(screen.getByRole('contentinfo')).toHaveTextContent('Serving Oakwood, Ohio.')
  })

  test('MapFrame states', () => {
    const { rerender } = render(<MapFrame state="loading" label="Walk route" />)
    expect(screen.getByRole('region', { name: 'Walk route' })).toHaveAttribute('aria-busy', 'true')
    rerender(<MapFrame state="live" label="Walk route" />)
    expect(screen.getByText('Live')).toBeInTheDocument()
    rerender(<MapFrame state="offline" label="Walk route" updatedText="Updated 2 min ago" />)
    expect(screen.getByText('Offline')).toBeInTheDocument()
    expect(screen.getByText('Updated 2 min ago')).toBeInTheDocument()
  })
})

describe('Table', () => {
  interface R {
    id: string
    dog: string
    n: number
  }
  const rows: R[] = [
    { id: 'a', dog: 'Pepper', n: 2 },
    { id: 'b', dog: 'Biscuit', n: 1 },
  ]

  function Sortable() {
    const [sort, setSort] = useState<TableSort>({ key: 'dog', direction: 'asc' })
    return (
      <Table
        caption="Walks"
        rows={sortRows(rows, sort, (r, k) => (k === 'n' ? r.n : r.dog))}
        rowKey={(r) => r.id}
        sort={sort}
        onSortChange={setSort}
        columns={[
          { key: 'dog', header: 'Dog', sortable: true },
          { key: 'n', header: 'Walks', align: 'right' },
        ]}
      />
    )
  }

  test('sorts with aria-sort on the header', async () => {
    render(<Sortable />)
    const table = screen.getByRole('table', { name: 'Walks' })
    const header = within(table).getByRole('columnheader', { name: /Dog/ })
    expect(header).toHaveAttribute('aria-sort', 'ascending')
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('Biscuit')
    await userEvent.click(within(header).getByRole('button'))
    expect(header).toHaveAttribute('aria-sort', 'descending')
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('Pepper')
  })

  test('empty and loading', () => {
    const { rerender } = render(<Table caption="Incidents" rows={[] as R[]} rowKey={(r) => r.id} columns={[{ key: 'dog', header: 'Dog' }]} empty="No open incidents." />)
    expect(screen.getByText('No open incidents.')).toBeInTheDocument()
    rerender(<Table caption="Incidents" rows={[] as R[]} rowKey={(r) => r.id} loading columns={[{ key: 'dog', header: 'Dog' }]} />)
    expect(screen.getByRole('table')).toHaveAttribute('aria-busy', 'true')
  })
})

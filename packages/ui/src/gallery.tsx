/**
 * The /dev/ui gallery: every component in every state (design system, rule 6). The web app
 * mounts <Gallery /> at /dev/ui. Hover, pressed and focus are forced with data-hover,
 * data-pressed and data-focus so screenshots show them without a pointer.
 */
import { useState, type ReactNode } from 'react'
import { Bell, CalendarPlus, Dog, House, Inbox, MessageCircle, Plus, Search, User, Footprints } from 'lucide-react'
import {
  Alert,
  Avatar,
  Badge,
  Banner,
  BottomNav,
  BottomSheet,
  Button,
  Card,
  Checkbox,
  Chip,
  DatePicker,
  DateTimePicker,
  EmptyState,
  Footer,
  FooterColumn,
  FormField,
  GoldRule,
  Icon,
  IconButton,
  Link,
  MapFrame,
  Modal,
  Monogram,
  Money,
  PhotoCard,
  PriceLine,
  ProgressBar,
  RadioGroup,
  RatingStars,
  Receipt,
  Select,
  Skeleton,
  SkeletonText,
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
  TopBarLink,
  statusMeta,
  sortRows,
  useToast,
  type ButtonVariant,
  type TableSort,
  type TimeSlot,
  type WalkStatus,
} from './index'

/** One gallery section. data-component lets the tests check that every component is shown. */
function Section({ name, note, children }: { name: string; note?: string; children: ReactNode }) {
  return (
    <section data-component={name} aria-labelledby={`g-${name}`} className="flex flex-col gap-md border-t border-default pt-lg">
      <h2 id={`g-${name}`} className="text-heading text-primary">
        {name}
      </h2>
      {note ? <p className="max-w-prose text-small text-secondary">{note}</p> : null}
      {children}
    </section>
  )
}

function State({ label, children, dark = false }: { label: string; children: ReactNode; dark?: boolean }) {
  return (
    <div className="flex flex-col gap-xs">
      <span className="text-label uppercase text-secondary">{label}</span>
      <div className={dark ? 'rounded-card bg-inverse p-md' : undefined}>{children}</div>
    </div>
  )
}

const Row = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-start gap-lg">{children}</div>

/** A 1 x 1 transparent image stands in for real photography in the gallery. */
const PHOTO = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

const slots: TimeSlot[] = [
  { value: '16:00', label: '4:00 PM', available: true },
  { value: '16:30', label: '4:30 PM', available: true },
  { value: '17:00', label: '5:00 PM', available: false, reason: 'No walkers are free at 5:00. Try 4:30 or 5:30.' },
  { value: '17:30', label: '5:30 PM', available: true },
]

interface WalkRow {
  id: string
  dog: string
  walker: string
  time: string
  totalCents: number
}
const walkRows: WalkRow[] = [
  { id: '1', dog: 'Biscuit', walker: 'Maya', time: 'Tue 4:30 PM', totalCents: 2800 },
  { id: '2', dog: 'Pepper', walker: 'Sam', time: 'Wed 9:00 AM', totalCents: 4250 },
  { id: '3', dog: 'Juniper', walker: 'Ari', time: 'Thu 12:15 PM', totalCents: 1500 },
]

function ToastDemo() {
  const toast = useToast()
  return (
    <Button variant="secondary" onClick={() => toast.show("Biscuit's walk is booked for Tuesday at 4:30.", 'success')}>
      Show a toast
    </Button>
  )
}

export type GalleryDialog = 'modal' | 'modal-loading' | 'sheet' | null

export interface GalleryProps {
  /** Open a dialog on first render, for screenshots of the open state. */
  openDialog?: GalleryDialog
}

const variants: ButtonVariant[] = ['primary', 'secondary', 'ghost', 'danger']
const statuses = Object.keys(statusMeta) as WalkStatus[]

export function Gallery({ openDialog = null }: GalleryProps) {
  const [dialog, setDialog] = useState<GalleryDialog>(openDialog)
  const [chips, setChips] = useState({ small: true, medium: false })
  const [time, setTime] = useState<string | undefined>('16:30')
  const [date, setDate] = useState('2026-12-01')
  const [rating, setRating] = useState(4)
  const [sort, setSort] = useState<TableSort>({ key: 'time', direction: 'asc' })
  const [infoOpen, setInfoOpen] = useState(true)
  const [service, setService] = useState('walk30')

  const sorted = sortRows(walkRows, sort, (r, k) => (k === 'total' ? r.totalCents : String(r[k as keyof WalkRow])))

  return (
    <ToastProvider>
      <div className="min-h-full bg-page text-primary">
        <TopBar
          nav={
            <>
              <TopBarLink href="#buttons" current>
                Components
              </TopBarLink>
              <TopBarLink href="#tokens">Tokens</TopBarLink>
            </>
          }
          actions={<IconButton icon={Bell} label="Notifications" tone="inverse" />}
        />
        <main id="main" className="mx-auto flex max-w-content flex-col gap-xl px-md py-xl">
          <header className="flex flex-col gap-sm">
            <h1 className="font-serif text-display text-primary">Design system gallery</h1>
            <p className="max-w-prose text-body text-secondary">Every component in every state. This page is the visual source of truth for screenshots and review.</p>
          </header>

          <Section name="Type and color" note="Type scale and the brand surfaces.">
            <div id="tokens" className="flex flex-col gap-sm">
              <p className="font-serif text-display">Display 40/44</p>
              <p className="font-serif text-title">Title 32/38</p>
              <p className="font-serif text-price">$28</p>
              <p className="text-heading">Heading 20/26</p>
              <p className="text-body">Body 16/24. Maya is on her way to you.</p>
              <p className="text-small text-secondary">Secondary 14/20. Updated 2 min ago.</p>
              <p className="text-caption">Caption 12/16</p>
              <p className="text-label uppercase">Label 13 bold</p>
            </div>
            <Row>
              {(['bg-page', 'bg-surface border border-default', 'bg-inverse', 'bg-inverse-deep', 'bg-accent', 'bg-accent-tint', 'bg-success-tint', 'bg-warning-tint', 'bg-danger-tint'] as const).map((c) => (
                <span key={c} className={`flex size-2xl items-end rounded-card p-xs text-caption ${c} ${c.startsWith('bg-inverse') ? 'text-inverse' : 'text-primary'}`}>
                  {c.split(' ')[0]?.replace('bg-', '')}
                </span>
              ))}
            </Row>
          </Section>

          <Section name="Icon" note="Lucide, 20 px inline and 24 px in bars, stroke 1.75.">
            <Row>
              <Icon icon={Dog} />
              <Icon icon={Dog} size="bar" />
              <span className="inline-flex items-center gap-xs text-body">
                <Icon icon={Footprints} /> With a word
              </span>
            </Row>
          </Section>

          <Section name="Button" note="Primary, secondary, ghost and danger in each state; lg is the walker app's 56 px button.">
            <div id="buttons" className="flex flex-col gap-lg">
              {variants.map((v) => (
                <Row key={v}>
                  <State label={`${v} default`}>
                    <Button variant={v}>Book a walk</Button>
                  </State>
                  <State label="hover">
                    <Button variant={v} data-hover="">
                      Book a walk
                    </Button>
                  </State>
                  <State label="pressed">
                    <Button variant={v} data-pressed="">
                      Book a walk
                    </Button>
                  </State>
                  <State label="focus">
                    <Button variant={v} data-focus="">
                      Book a walk
                    </Button>
                  </State>
                  <State label="disabled">
                    <Button variant={v} disabled>
                      Book a walk
                    </Button>
                  </State>
                  <State label="loading">
                    <Button variant={v} loading>
                      Book a walk
                    </Button>
                  </State>
                </Row>
              ))}
              <Row>
                <State label="lg">
                  <Button size="lg">Start walk</Button>
                </State>
                <State label="with icon">
                  <Button variant="secondary" leadingIcon={CalendarPlus}>
                    Rebook
                  </Button>
                </State>
                <State label="full width">
                  <div className="w-full sm:w-auto">
                    <Button fullWidth>Pay and book</Button>
                  </div>
                </State>
              </Row>
            </div>
          </Section>

          <Section name="IconButton">
            <Row>
              <State label="default">
                <IconButton icon={Search} label="Search" />
              </State>
              <State label="pressed">
                <IconButton icon={Search} label="Search" data-pressed="" />
              </State>
              <State label="focus">
                <IconButton icon={Search} label="Search" data-focus="" />
              </State>
              <State label="disabled">
                <IconButton icon={Search} label="Search" disabled />
              </State>
              <State label="with label">
                <IconButton icon={Plus} label="Add a dog" showLabel />
              </State>
              <State label="on navy" dark>
                <IconButton icon={Bell} label="Notifications" tone="inverse" />
              </State>
            </Row>
          </Section>

          <Section name="Link">
            <Row>
              <Link href="#terms">Read the cancellation terms</Link>
              <Link href="#help" tone="subtle">
                Help center
              </Link>
              <Link href="https://example.com" external>
                External page
              </Link>
              <State label="on navy" dark>
                <Link href="#walkers" tone="inverse">
                  Walk with us
                </Link>
              </State>
            </Row>
          </Section>

          <Section name="FormField" note="Wraps any control with a label, a helper line and an error.">
            <FormField label="Gate code" help="Shown only to the walker on your walk." error="Enter the gate code, or leave it empty.">
              {(p) => <input {...p} className="block w-full min-h-tap rounded-control border border-control bg-surface px-md text-body" />}
            </FormField>
          </Section>

          <Section name="TextField">
            <div className="grid gap-lg md:grid-cols-2">
              <TextField label="Dog's name" help="As your walker should say it." placeholder="Biscuit" />
              <TextField label="Email" type="email" data-focus="" help="Focus state." />
              <TextField label="Phone" type="tel" defaultValue="555-0100" help="Filled state." />
              <TextField label="Email" type="email" defaultValue="owner@" error="Enter a full email address, like name@example.com." required />
              <TextField label="Street" defaultValue="Far Hills Ave" disabled help="Disabled state." />
            </div>
          </Section>

          <Section name="TextArea">
            <TextArea label="Notes for the walker" help="Leash habits, treats, anything Biscuit needs." />
            <TextArea label="Notes for the walker" defaultValue="!" error="Notes must be under 500 characters." />
          </Section>

          <Section name="Select" note="The open state is the platform's own list.">
            <div className="grid gap-lg md:grid-cols-2">
              <Select
                label="Service"
                value={service}
                onChange={(e) => setService(e.target.value)}
                options={[
                  { value: 'walk30', label: '30-minute walk' },
                  { value: 'walk60', label: '60-minute walk' },
                  { value: 'check15', label: '15-minute check-in' },
                ]}
              />
              <Select label="Dog size" placeholder="Choose a size" options={[{ value: 's', label: 'Small' }, { value: 'm', label: 'Medium' }]} defaultValue="" />
              <Select label="Dog size" options={[{ value: 's', label: 'Small' }]} error="Choose your dog's size." />
              <Select label="Dog size" options={[{ value: 's', label: 'Small' }]} disabled />
            </div>
          </Section>

          <Section name="Checkbox">
            <Row>
              <Checkbox label="Text me when the walker arrives" />
              <Checkbox label="Email me the walk report" defaultChecked />
              <Checkbox label="Focus" data-focus="" />
              <Checkbox label="Disabled" disabled />
              <Checkbox label="I have read the cancellation terms" error="Check this box to continue." />
            </Row>
          </Section>

          <Section name="RadioGroup">
            <div className="grid gap-lg md:grid-cols-2">
              <RadioGroup
                legend="If you cancel late"
                name="refund"
                defaultValue="credit"
                options={[
                  { value: 'credit', label: 'Keep it as credit', help: 'Applied to your next walk automatically.' },
                  { value: 'card', label: 'Refund to my card' },
                ]}
              />
              <RadioGroup legend="Walk length" name="len" options={[{ value: '30', label: '30 minutes' }, { value: '60', label: '60 minutes', disabled: true }]} error="Choose a walk length." />
            </div>
          </Section>

          <Section name="Switch" note="The catalog's Toggle.">
            <div className="grid max-w-prose gap-sm">
              <Switch label="Push notifications" />
              <Switch label="Weekly summary email" defaultChecked />
              <Switch label="SMS fallback" disabled />
              <Switch label="Share photos with family" error="Add a family email first." />
            </div>
          </Section>

          <Section name="DatePicker">
            <Row>
              <DatePicker label="Day" min="2026-12-01" max="2026-12-31" />
              <DatePicker label="Day" value={date} onChange={setDate} />
              <DatePicker label="Day" disabled />
            </Row>
          </Section>

          <Section name="TimePicker" note="Only bookable times can be chosen; a tap on a closed time says why.">
            <div className="grid gap-lg md:grid-cols-2">
              <TimePicker label="Start time" slots={slots} value={time} onChange={setTime} />
              <TimePicker label="Start time" slots={slots} />
              <TimePicker label="Start time" slots={[]} loading />
              <TimePicker label="Start time" slots={[]} />
            </div>
          </Section>

          <Section name="DateTimePicker">
            <DateTimePicker date={date} onDateChange={setDate} slots={slots} time={time} onTimeChange={setTime} min="2026-12-01" />
          </Section>

          <Section name="Card">
            <Row>
              <Card className="max-w-prose">Flat card with a 1 px border.</Card>
              <Card variant="floating" className="max-w-prose">
                Floating card with the one shadow.
              </Card>
            </Row>
          </Section>

          <Section name="PhotoCard">
            <div className="grid gap-lg sm:grid-cols-2 lg:grid-cols-4">
              <PhotoCard alt="Biscuit on Far Hills Avenue" title="Biscuit" meta="Tuesday 4:30 PM with Maya" badge={<StatusBadge status="assigned" />} />
              <PhotoCard alt="Pepper" title="Pepper" meta="Pressed state" onPress={() => undefined} />
              <PhotoCard alt="Loading" title="" loading />
              <PhotoCard alt="Juniper" title="Thursday 12:15" meta="30-minute walk" unavailable unavailableText="Another walker took this shift." />
            </div>
          </Section>

          <Section name="Money">
            <Row>
              <Money cents={2800} variant="price" />
              <Money cents={1250} />
              <Money cents={-350} />
              <Money cents={2800} alwaysCents />
            </Row>
          </Section>

          <Section name="PriceLine" note="Default, discount, credit and total rows inside a Receipt.">
            <Card className="max-w-prose">
              <Receipt>
                <PriceLine label="30-minute walk" cents={2500} />
                <PriceLine label="Same-day booking" cents={500} note="Booked under 24 hours ahead" />
                <PriceLine label="Promo WELCOME" cents={300} variant="discount" />
                <PriceLine label="Credit" cents={1400} variant="credit" note="From your canceled walk" />
                <PriceLine label="Total" cents={1300} variant="total" />
              </Receipt>
            </Card>
          </Section>

          <Section name="Receipt">
            <Receipt label="Receipt">
              <PriceLine label="60-minute walk" cents={4250} alwaysCents />
              <PriceLine label="Total" cents={4250} variant="total" alwaysCents />
            </Receipt>
          </Section>

          <Section name="RatingStars">
            <Row>
              <State label="read-only">
                <RatingStars value={4.5} count={12} />
              </State>
              <State label="input">
                <RatingStars value={rating} onChange={setRating} label="Rate Maya" />
              </State>
            </Row>
          </Section>

          <Section name="Chip">
            <Row>
              <Chip selected={chips.small} onToggle={(s) => setChips((c) => ({ ...c, small: s }))}>
                Small dogs
              </Chip>
              <Chip selected={chips.medium} onToggle={(s) => setChips((c) => ({ ...c, medium: s }))}>
                Medium dogs
              </Chip>
              <Chip data-focus="">Focus</Chip>
              <Chip disabled>Disabled</Chip>
            </Row>
          </Section>

          <Section name="Badge">
            <Row>
              {(['neutral', 'accent', 'success', 'warning', 'danger'] as const).map((t) => (
                <Badge key={t} tone={t}>
                  {t}
                </Badge>
              ))}
              <span className="rounded-card bg-inverse p-sm">
                <Badge tone="inverse">On navy</Badge>
              </span>
            </Row>
          </Section>

          <Section name="StatusBadge" note="Icon and word for every walk state; color in the background only.">
            <Row>
              {statuses.map((s) => (
                <StatusBadge key={s} status={s} />
              ))}
            </Row>
          </Section>

          <Section name="Banner">
            <div className="flex flex-col gap-sm">
              {infoOpen ? (
                <Banner tone="info" title="Weather" onDismiss={() => setInfoOpen(false)}>
                  Heavy rain is forecast for Tuesday afternoon.
                </Banner>
              ) : null}
              <Banner tone="success" title="Card saved">
                Your next walk will use the Visa ending 4242.
              </Banner>
              <Banner tone="warning" title="Walks on hold">
                Walks are paused for ice until 2:00 PM. You will not be charged.
              </Banner>
              <Banner tone="error" title="Your card was declined." action={<Button variant="secondary">Try another card</Button>}>
                Try another card.
              </Banner>
            </div>
          </Section>

          <Section name="Alert" note="Same component as Banner.">
            <Alert tone="info">Your walker can see your access notes from when they take the walk.</Alert>
          </Section>

          <Section name="Toast">
            <div className="flex max-w-prose flex-col gap-sm">
              <Toast tone="info">Message sent to Maya.</Toast>
              <Toast tone="success">Biscuit&apos;s walk is booked for Tuesday at 4:30.</Toast>
              <Toast tone="warning">You are offline. Changes will sync.</Toast>
              <Toast tone="error" action={<Button variant="secondary">Retry</Button>}>
                That did not save.
              </Toast>
              <ToastDemo />
            </div>
          </Section>

          <Section name="Modal" note="Closed, open and loading. Focus is trapped; Escape closes.">
            <Row>
              <Button variant="secondary" onClick={() => setDialog('modal')}>
                Open modal
              </Button>
              <Button variant="secondary" onClick={() => setDialog('modal-loading')}>
                Open loading modal
              </Button>
            </Row>
            <Modal
              open={dialog === 'modal' || dialog === 'modal-loading'}
              loading={dialog === 'modal-loading'}
              onClose={() => setDialog(null)}
              title="Cancel this walk?"
              description="You'll get a $14 credit."
              footer={
                <>
                  <Button variant="secondary" onClick={() => setDialog(null)}>
                    Keep walk
                  </Button>
                  <Button variant="danger" onClick={() => setDialog(null)}>
                    Cancel walk
                  </Button>
                </>
              }
            >
              <RadioGroup legend="Return the rest as" name="cancel-return" defaultValue="credit" options={[{ value: 'credit', label: 'Credit' }, { value: 'card', label: 'Refund to my card' }]} />
            </Modal>
          </Section>

          <Section name="BottomSheet">
            <Button variant="secondary" onClick={() => setDialog('sheet')}>
              Open sheet
            </Button>
            <BottomSheet open={dialog === 'sheet'} onClose={() => setDialog(null)} title="Maya" description="Your walker today" footer={<Button leadingIcon={MessageCircle}>Message Maya</Button>}>
              <Row>
                <Avatar name="Maya" size="lg" />
                <RatingStars value={5} count={31} />
              </Row>
            </BottomSheet>
          </Section>

          <Section name="Tabs">
            <Tabs
              label="My walkers"
              tabs={[
                { id: 'past', label: 'Past walkers', content: <p className="text-body">Maya, Sam and Ari.</p> },
                { id: 'blocked', label: 'Blocked', content: <p className="text-body">No blocked walkers.</p> },
                { id: 'off', label: 'Disabled tab', content: null, disabled: true },
              ]}
            />
          </Section>

          <Section name="Stepper">
            <Stepper label="Booking progress" current={2} steps={[{ label: 'Dog and service' }, { label: 'Day and time' }, { label: 'Notes' }, { label: 'Review' }, { label: 'Pay' }]} />
            <Stepper
              orientation="vertical"
              label="Intake progress"
              current={1}
              steps={[{ label: 'Your dog', description: 'Name, size, photo' }, { label: 'Health', description: 'Vet and medical notes' }, { label: 'Home access', description: 'How your walker gets in' }]}
            />
          </Section>

          <Section name="ProgressBar">
            <ProgressBar label="Dog profile" value={3} max={8} valueText="3 of 8" />
            <ProgressBar label="Dog profile" value={8} max={8} />
          </Section>

          <Section name="Table" note="Default and sorted, then empty and loading.">
            <Table
              caption="Upcoming walks"
              rowKey={(r) => r.id}
              sort={sort}
              onSortChange={setSort}
              rows={sorted}
              columns={[
                { key: 'dog', header: 'Dog', sortable: true },
                { key: 'walker', header: 'Walker' },
                { key: 'time', header: 'Time', sortable: true },
                { key: 'total', header: 'Total', align: 'right', sortable: true, cell: (r) => <Money cents={r.totalCents} /> },
              ]}
            />
            <Table caption="Open incidents" rowKey={(r: WalkRow) => r.id} rows={[]} columns={[{ key: 'dog', header: 'Dog' }]} empty="No open incidents." />
            <Table caption="Shifts needing attention" rowKey={(r: WalkRow) => r.id} rows={[]} loading columns={[{ key: 'dog', header: 'Dog' }, { key: 'time', header: 'Time' }]} />
          </Section>

          <Section name="EmptyState">
            <EmptyState icon={Inbox} title="No walks yet" body="Book Biscuit's first walk and it will show here." action={<Button>Book a walk</Button>} />
          </Section>

          <Section name="Skeleton" note="Placeholders in the final layout's shape.">
            <Row>
              <Skeleton shape="circle" className="size-tap" />
              <Skeleton className="h-2xl w-2xl" />
              <SkeletonText lines={3} className="w-full max-w-prose" />
            </Row>
          </Section>

          <Section name="Avatar" note="Image and initials fallback.">
            <Row>
              <Avatar name="Biscuit" src={PHOTO} alt="Biscuit" size="lg" />
              <Avatar name="Maya Ortiz" size="lg" />
              <Avatar name="Sam" />
              <Avatar name="Ari" size="sm" />
            </Row>
          </Section>

          <Section name="MapFrame" note="Loading, live and offline (last known position with its age).">
            <div className="grid gap-lg md:grid-cols-3">
              <MapFrame state="loading" label="Biscuit's walk route" />
              <MapFrame state="live" label="Biscuit's walk route" />
              <MapFrame state="offline" label="Biscuit's walk route" updatedText="Updated 2 min ago" />
            </div>
          </Section>

          <Section name="Monogram">
            <Row>
              <Monogram size="min" label="Oakwood Pet Care" />
              <Monogram label="Oakwood Pet Care" />
              <span className="rounded-card bg-inverse p-sm">
                <Monogram size="lg" label="Oakwood Pet Care" />
              </span>
            </Row>
          </Section>

          <Section name="GoldRule">
            <GoldRule />
            <GoldRule hero />
          </Section>

          <Section name="TopBar" note="Default and scrolled.">
            <div className="flex flex-col gap-md">
              <TopBar mainId="main" actions={<Button>Book a free meet and greet</Button>} />
              <TopBar mainId="main" scrolled actions={<IconButton icon={Bell} label="Notifications" tone="inverse" />} />
            </div>
          </Section>

          <Section name="BottomNav" note="Phones only (hidden from 768 px). Shown here in place.">
            <div className="relative h-2xl overflow-hidden rounded-card border border-default [&>nav]:absolute [&>nav]:flex">
              <BottomNav
                items={[
                  { href: '#home', label: 'Home', icon: House, current: true },
                  { href: '#book', label: 'Book', icon: CalendarPlus },
                  { href: '#walks', label: 'Walks', icon: Footprints },
                  { href: '#messages', label: 'Messages', icon: MessageCircle, badge: 2 },
                  { href: '#account', label: 'Account', icon: User },
                ]}
              />
            </div>
          </Section>

          <Section name="Footer">
            <Footer legal="Serving Oakwood, Ohio and up to 2 miles beyond.">
              <FooterColumn title="Company" links={[{ href: '#pricing', label: 'Pricing' }, { href: '#walkers', label: 'Walk with us' }]} />
              <FooterColumn title="Policies" links={[{ href: '#terms', label: 'Terms' }, { href: '#privacy', label: 'Privacy' }]} />
            </Footer>
          </Section>
        </main>
      </div>
    </ToastProvider>
  )
}

export default Gallery

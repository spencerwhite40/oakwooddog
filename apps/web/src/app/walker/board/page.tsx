import { ClipboardList, Lock } from 'lucide-react'
import { Banner, Checkbox, EmptyState, Select, buttonClasses } from '@opc/ui'
import { boardSorts } from '@opc/core'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { withUser } from '@/lib/db'
import { lockedReason, readStatus } from '@/lib/walker'
import { parseBoardQuery, readBoard, viewBoard } from '@/lib/walkerBoard'
import { SERVICE_WORDS, SIZE_WORDS, nextDays } from '@/lib/walkerFormat'
import { PageHead, ShiftCard } from '@/components/walker/WalkerParts'

export const metadata = { title: 'Open board' }

const SORT_WORDS: Record<(typeof boardSorts)[number], string> = { soonest: 'Soonest first', pay: 'Highest pay first', distance: 'Closest first' }

/** W-03 open board (WP-3.5). Rows come from board_shifts(): area and distance only, never the address. */
export default async function BoardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requireRole('walker')
  // The business owner walking their own clients: these are walks nobody holds yet, not paid jobs.
  const owner = s.role === 'admin'
  const cfg = await getConfig()
  const params = await searchParams
  const q = parseBoardQuery(params)
  const favOnly = params.fav === '1'
  const now = new Date()
  const { status, rows } = await withUser(s.userId, async (c) => ({ status: await readStatus(c, s.userId, cfg), rows: await readBoard(c, cfg, now) }))
  // null means the walker is cleared to claim; only a missing profile is refused outright.
  const block = status ? status.claimBlock : 'FORBIDDEN'
  if (block)
    return (
      <>
        <PageHead title={owner ? 'Unassigned walks' : 'Open board'} />
        <EmptyState
          icon={Lock}
          title="The board is locked for now"
          body={lockedReason(block)}
          action={
            <a href={block === 'TRAINING_REQUIRED' ? '/walker/training' : block === 'AGREEMENT_REQUIRED' ? '/walker/agreement' : '/walker'} className={buttonClasses('primary', 'lg')}>
              {block === 'TRAINING_REQUIRED' ? 'Start training' : block === 'AGREEMENT_REQUIRED' ? 'Sign the agreement' : 'See your checklist'}
            </a>
          }
        />
      </>
    )
  const shown = viewBoard(favOnly ? rows.filter((r) => r.favorite) : rows, q, cfg)
  const filtered = favOnly || shown.length !== rows.length
  return (
    <>
      <PageHead
        title={owner ? 'Unassigned walks' : 'Open board'}
        lead={owner ? 'Walks clients booked that are not on your list yet. Take one and it joins your day.' : 'Claim a walk and the pay locks in. Pay goes up as the walk gets closer, so it may be higher later.'}
      />
      {status?.paused ? <Banner tone="info">You are on a break, so auto-book skips you. You can still claim walks here.</Banner> : null}
      <details open={filtered} className="group rounded-card border border-default bg-surface">
        <summary className="flex min-h-tap-lg cursor-pointer list-none items-center justify-between gap-sm px-md text-heading [&::-webkit-details-marker]:hidden">
          <span>Filter and sort{filtered ? ' (on)' : ''}</span>
          <span aria-hidden="true" className="text-secondary transition-transform group-open:rotate-180">⌄</span>
        </summary>
      <form method="get" className="grid grid-cols-2 gap-sm border-t border-default p-md md:grid-cols-5" aria-label="Filter and sort">
        <Select
          label="Day"
          name="day"
          defaultValue={q.day ?? ''}
          options={[{ value: '', label: 'Any day' }, ...nextDays(14, now)]}
        />
        <Select
          label="Service"
          name="service"
          defaultValue={q.service ?? ''}
          options={[{ value: '', label: 'Any' }, ...Object.entries(SERVICE_WORDS).map(([value, label]) => ({ value, label }))]}
        />
        <Select
          label="Distance"
          name="miles"
          defaultValue={q.maxMiles ? String(q.maxMiles) : ''}
          options={[{ value: '', label: 'Any distance' }, ...[1, 2, 3, 5, 10].map((m) => ({ value: String(m), label: `Within ${m} ${m === 1 ? 'mile' : 'miles'}` }))]}
        />
        <Select
          label="Dog size"
          name="size"
          defaultValue={q.maxSize ?? ''}
          options={[{ value: '', label: 'Any size' }, ...Object.entries(SIZE_WORDS).map(([value, label]) => ({ value, label: `Up to ${label.toLowerCase()}` }))]}
        />
        <Select label="Sort" name="sort" defaultValue={q.sort} options={boardSorts.filter((v) => !owner || v !== 'pay').map((v) => ({ value: v, label: SORT_WORDS[v] }))} />
        <Checkbox name="fav" value="1" label="Saved walks only" defaultChecked={favOnly} className="col-span-2 md:col-span-5" />
        <div className="col-span-2 flex flex-wrap gap-sm md:col-span-5">
          <button type="submit" className={buttonClasses('secondary')}>
            Show walks
          </button>
          {filtered || q.sort !== 'soonest' ? (
            <a href="/walker/board" className={buttonClasses('ghost')}>
              Clear filters
            </a>
          ) : null}
        </div>
      </form>
      </details>
      <p className="text-small text-secondary" aria-live="polite">
        {shown.length} of {rows.length} open {rows.length === 1 ? 'walk' : 'walks'}
      </p>
      {shown.length ? (
        <ul className="flex flex-col gap-md">
          {shown.map((r) => (
            <ShiftCard key={r.id} shift={r} now={now} canClaim owner={owner} />
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={ClipboardList}
          title={rows.length ? 'No walks match these filters' : owner ? 'Every walk is on your list' : 'No open walks right now'}
          body={rows.length ? 'Try another day or a wider distance.' : owner ? 'New bookings go straight to you.' : 'New walks show up here as owners book. Turn on auto-book and we can claim ones that fit you.'}
          action={
            rows.length ? (
              <a href="/walker/board" className={buttonClasses('secondary', 'lg')}>
                Clear filters
              </a>
            ) : (
              <a href="/walker/availability" className={buttonClasses('secondary', 'lg')}>
                Set up auto-book
              </a>
            )
          }
        />
      )}
    </>
  )
}

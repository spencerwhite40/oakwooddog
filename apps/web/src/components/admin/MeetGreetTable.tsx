'use client'

import { useMemo, useState, useTransition } from 'react'
import { Mail, MessageSquare, Phone } from 'lucide-react'
import { Badge, EmptyState, Icon, Select, Table, buttonClasses, sortRows, useToast, type TableSort } from '@opc/ui'
import { setMeetGreetStatus } from '@/server/adminActions'
import { MEET_GREET_STATUSES, type MeetGreetStatus } from '@/lib/meetGreet'
import { nyDateTime } from '@/components/admin/DataTable'

export type MeetGreetRow = {
  id: string
  name: string
  email: string
  phone: string
  address: string
  dogsText: string
  preferredTimes: string | null
  inServiceArea: boolean | null
  distanceMiles: number | null
  status: MeetGreetStatus
  createdAt: string
}

const LABEL: Record<MeetGreetStatus, string> = { new: 'New', contacted: 'Contacted', scheduled: 'Scheduled', done: 'Done', declined: 'Declined' }

function StatusSelect({ row }: { row: MeetGreetRow }) {
  const [value, setValue] = useState(row.status)
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <Select
      label={<span className="sr-only">Status for {row.name}</span>}
      name={`status-${row.id}`}
      value={value}
      disabled={pending}
      onChange={(e) => {
        const next = e.target.value as MeetGreetStatus
        const prev = value
        setValue(next)
        start(async () => {
          const r = await setMeetGreetStatus(row.id, next)
          if (!r.ok) {
            setValue(prev)
            toast.show(r.message, 'error')
          } else toast.show(`${row.name}: ${LABEL[next]}`, 'success')
        })
      }}
      options={MEET_GREET_STATUSES.map((s) => ({ value: s, label: LABEL[s] }))}
    />
  )
}

/** WP-1.7: meet-and-greet requests with status changes (audited by the server). */
export function MeetGreetTable({ rows }: { rows: MeetGreetRow[] }) {
  const [sort, setSort] = useState<TableSort>({ key: 'createdAt', direction: 'desc' })
  const [filter, setFilter] = useState<'open' | 'all'>('open')
  const shown = useMemo(() => {
    const list = filter === 'open' ? rows.filter((r) => r.status !== 'done' && r.status !== 'declined') : rows
    return sortRows(list, sort, (r, k) => (r as unknown as Record<string, string | number | null>)[k] ?? '')
  }, [rows, sort, filter])

  return (
    <div className="flex flex-col gap-md">
      <div className="flex items-end gap-md">
        <Select
          label="Show"
          name="filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value as 'open' | 'all')}
          options={[
            { value: 'open', label: 'Open requests' },
            { value: 'all', label: 'All requests' },
          ]}
        />
      </div>
      {/* On a phone: one card per request, with call, text and email one tap away. */}
      <section aria-label="Introduction requests" className="flex flex-col gap-sm md:hidden">
        {shown.length === 0 ? <EmptyState title="No open requests." body="New requests from the introduction form show up here." /> : null}
        {shown.map((r) => (
          <article key={r.id} className="flex flex-col gap-sm rounded-card border border-default bg-surface p-md">
            <div className="flex items-start justify-between gap-sm">
              <div className="flex min-w-0 flex-col">
                <h3 className="text-heading">{r.name}</h3>
                <p className="text-small text-secondary">Received {nyDateTime(r.createdAt)}</p>
              </div>
              {r.status === 'new' ? <Badge tone="accent">New</Badge> : null}
            </div>
            <p className="text-body">{r.dogsText}</p>
            {r.preferredTimes ? <p className="text-small"><span className="text-secondary">Prefers </span>{r.preferredTimes}</p> : null}
            <p className="flex flex-col gap-xs text-small">
              {r.address}
              {r.inServiceArea === false ? (
                <span>
                  <Badge tone="warning">Outside area{r.distanceMiles != null ? `, ${r.distanceMiles} mi` : ''}</Badge>
                </span>
              ) : null}
            </p>
            <div className="grid grid-cols-3 gap-xs">
              <a className={buttonClasses('secondary', 'md', true)} href={`tel:${r.phone}`}>
                <Icon icon={Phone} /> Call
              </a>
              <a className={buttonClasses('secondary', 'md', true)} href={`sms:${r.phone}`}>
                <Icon icon={MessageSquare} /> Text
              </a>
              <a className={buttonClasses('secondary', 'md', true)} href={`mailto:${r.email}`}>
                <Icon icon={Mail} /> Email
              </a>
            </div>
            <StatusSelect row={r} />
          </article>
        ))}
      </section>
      {/* The kit table's sort hints are absolutely positioned sr-only text; this clipping box keeps them from widening the page on a phone. */}
      <div className="relative hidden overflow-hidden md:block">
        <Table
        caption="Meet-and-greet requests"
        rows={shown}
        rowKey={(r) => r.id}
        sort={sort}
        onSortChange={setSort}
        empty={<EmptyState title="No open requests." body="New requests from the meet and greet form show up here." />}
        columns={[
          { key: 'createdAt', header: 'Received', sortable: true, cell: (r) => nyDateTime(r.createdAt) },
          { key: 'name', header: 'Name', sortable: true, cell: (r) => <span className="font-bold">{r.name}</span> },
          {
            key: 'email',
            header: 'Contact',
            cell: (r) => (
              <span className="flex flex-col">
                <a className="underline underline-offset-4" href={`mailto:${r.email}`}>
                  {r.email}
                </a>
                <a className="underline underline-offset-4" href={`tel:${r.phone}`}>
                  {r.phone}
                </a>
              </span>
            ),
          },
          {
            key: 'address',
            header: 'Address',
            cell: (r) => (
              <span className="flex flex-col gap-xs">
                {r.address}
                {r.inServiceArea === false ? <Badge tone="warning">Outside area{r.distanceMiles != null ? `, ${r.distanceMiles} mi` : ''}</Badge> : null}
                {r.inServiceArea == null ? <Badge tone="neutral">Address not checked</Badge> : null}
              </span>
            ),
          },
          { key: 'dogsText', header: 'Dogs', cell: (r) => r.dogsText },
          { key: 'preferredTimes', header: 'Preferred times', cell: (r) => r.preferredTimes ?? '' },
          { key: 'status', header: 'Status', sortable: true, cell: (r) => <StatusSelect row={r} /> },
        ]}
        />
      </div>
    </div>
  )
}

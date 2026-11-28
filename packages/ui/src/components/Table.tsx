'use client'

import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'
import { cx, focusRing } from '../lib/styles'
import { Icon } from './Icon'
import { Skeleton } from './Skeleton'

export type SortDirection = 'asc' | 'desc'

export interface TableColumn<Row> {
  key: string
  header: ReactNode
  /** Cell content; defaults to row[key]. */
  cell?: (row: Row) => ReactNode
  sortable?: boolean
  align?: 'left' | 'right'
}

export interface TableSort {
  key: string
  direction: SortDirection
}

export interface TableProps<Row> {
  /** Visible caption; also the table's accessible name. */
  caption: ReactNode
  columns: TableColumn<Row>[]
  rows: Row[]
  rowKey: (row: Row) => string
  sort?: TableSort
  /** Called with the next sort when a sortable header is pressed (sorting itself happens in the caller). */
  onSortChange?: (sort: TableSort) => void
  loading?: boolean
  /** Shown in place of rows when there are none: say what belongs here and the next action. */
  empty?: ReactNode
  /** Admin density: 8 px rows (design system, Admin console). */
  dense?: boolean
  className?: string
}

/** Admin list with sortable headers, loading rows and an empty state. */
export function Table<Row>({ caption, columns, rows, rowKey, sort, onSortChange, loading = false, empty, dense = true, className }: TableProps<Row>) {
  const pad = dense ? 'px-sm py-sm' : 'px-md py-md'
  return (
    <div className={cx('w-full overflow-x-auto rounded-card border border-default bg-surface', className)}>
      <table className="w-full border-collapse text-left text-small text-primary" aria-busy={loading || undefined}>
        <caption className="p-md text-left text-heading text-primary">{caption}</caption>
        <thead className="sticky top-0 bg-page">
          <tr>
            {columns.map((c) => {
              const active = sort?.key === c.key
              const ariaSort = active ? (sort?.direction === 'asc' ? 'ascending' : 'descending') : c.sortable ? 'none' : undefined
              return (
                <th key={c.key} scope="col" aria-sort={ariaSort} className={cx('border-b border-default font-bold', c.align === 'right' && 'text-right', c.sortable ? 'p-0' : pad)}>
                  {c.sortable ? (
                    <button
                      type="button"
                      onClick={() => onSortChange?.({ key: c.key, direction: active && sort?.direction === 'asc' ? 'desc' : 'asc' })}
                      className={cx('inline-flex min-h-tap w-full items-center gap-xs font-bold', c.align === 'right' && 'justify-end', pad, focusRing)}
                    >
                      {c.header}
                      <Icon icon={active ? (sort?.direction === 'asc' ? ArrowUp : ArrowDown) : ChevronsUpDown} />
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {loading ? (
            Array.from({ length: 3 }, (_, i) => (
              <tr key={`loading-${i}`} className="border-b border-default">
                {columns.map((c) => (
                  <td key={c.key} className={pad}>
                    <Skeleton shape="text" />
                  </td>
                ))}
              </tr>
            ))
          ) : rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="p-lg text-center text-body text-secondary">
                {empty ?? 'Nothing here yet.'}
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={rowKey(r)} className="border-b border-default last:border-b-0 hover:bg-page">
                {columns.map((c) => (
                  <td key={c.key} className={cx(pad, c.align === 'right' && 'text-right tabular-nums')}>
                    {c.cell ? c.cell(r) : String((r as Record<string, unknown>)[c.key] ?? '')}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
      {loading ? <p className="sr-only">Loading rows</p> : null}
    </div>
  )
}

/** Sort helper for callers: stable sort of rows by a key. */
export function sortRows<Row>(rows: Row[], sort: TableSort | undefined, value: (row: Row, key: string) => string | number): Row[] {
  if (!sort) return rows
  const dir = sort.direction === 'asc' ? 1 : -1
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const x = value(a.r, sort.key)
      const y = value(b.r, sort.key)
      return x < y ? -dir : x > y ? dir : a.i - b.i
    })
    .map((e) => e.r)
}

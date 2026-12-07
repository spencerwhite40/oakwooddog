import type { ReactNode } from 'react'
import { cx } from '@opc/ui'

export type DataRow = { key: string; cells: ReactNode[] }

/**
 * A plain, server-rendered admin table: caption, column headers and rows of ready cells. The @opc/ui Table is a
 * client component that takes cell functions, which server pages cannot pass; this one takes finished cells.
 */
export function DataTable({ caption, headers, rows, empty, align }: { caption: ReactNode; headers: string[]; rows: DataRow[]; empty?: ReactNode; align?: ('left' | 'right')[] }) {
  return (
    <div className="relative w-full overflow-x-auto rounded-card border border-default bg-surface">
      <table className="w-full border-collapse text-left text-small text-primary">
        <caption className="p-md text-left text-heading">{caption}</caption>
        <thead className="bg-page">
          <tr>
            {headers.map((h, i) => (
              <th key={h} scope="col" className={cx('border-b border-default px-sm py-xs font-bold', align?.[i] === 'right' && 'text-right')}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={headers.length} className="p-lg text-center text-body text-secondary">
                {empty ?? 'Nothing here yet.'}
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={r.key} className="border-b border-default last:border-b-0">
                {r.cells.map((c, i) => (
                  <td key={i} className={cx('px-sm py-xs align-top', align?.[i] === 'right' && 'text-right')}>
                    {c}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}

/** Date and time in Oakwood's zone, for admin tables. */
export const nyDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }) : ''

/** Date only, in Oakwood's zone. */
export const nyDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium' }) : '')

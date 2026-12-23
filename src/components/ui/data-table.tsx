import type { ReactNode } from 'react'
import { cn } from './cn'

export type Column<T> = {
  /** Leave it empty for a column of buttons. */
  header: string
  cell: (row: T) => ReactNode
  /** Right-align numbers and money. */
  align?: 'right'
  /** Leave this out on a phone. */
  hideOnPhone?: boolean
}

/**
 * A table on tablets and computers. On a phone every row becomes a small block: the first column is its title, the others follow as
 * name and value, so nothing is cut off or squeezed.
 */
export function DataTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  empty,
}: {
  caption: string
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => string
  empty?: ReactNode
}) {
  if (rows.length === 0 && empty) return <>{empty}</>
  const [title, ...rest] = columns
  return (
    <div className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
      <div
        role="region"
        aria-label={caption}
        tabIndex={0}
        className="relative hidden overflow-x-auto md:block"
      >
        <table className="w-full text-left">
          <caption className="sr-only">{caption}</caption>
          <thead className="border-b border-line bg-surface text-sm text-muted">
            <tr>
              {columns.map((c, i) => (
                <th
                  key={c.header || i}
                  scope="col"
                  className={cn(
                    'px-4 py-3 font-semibold whitespace-nowrap first:pl-5 last:pr-5',
                    c.align === 'right' && 'text-right',
                  )}
                >
                  {c.header || <span className="sr-only">What you can do</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={rowKey(r)} className="hover:bg-surface/70">
                {columns.map((c, i) => (
                  <td
                    key={c.header || i}
                    className={cn(
                      'px-4 py-3 align-middle first:pl-5 last:pr-5',
                      c.align === 'right' && 'nums text-right whitespace-nowrap',
                    )}
                  >
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul aria-label={caption} className="divide-y divide-line md:hidden">
        {rows.map((r) => (
          <li key={rowKey(r)} className="px-4 py-3.5">
            <div className="[overflow-wrap:anywhere]">{title?.cell(r)}</div>
            <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1">
              {rest
                .filter((c) => c.header && !c.hideOnPhone)
                .map((c) => ({ ...c, value: c.cell(r) }))
                // a block needs no line for something that is not there
                .filter((c) => c.value !== null && c.value !== undefined && c.value !== '')
                .map((c) => (
                  <div key={c.header} className="contents">
                    <dt className="text-sm text-muted">{c.header}</dt>
                    <dd className={cn('text-right [overflow-wrap:anywhere]', c.align && 'nums')}>
                      {c.value}
                    </dd>
                  </div>
                ))}
            </dl>
            {rest
              .filter((c) => !c.header)
              .map((c, i) => (
                <div key={i} className="mt-3">
                  {c.cell(r)}
                </div>
              ))}
          </li>
        ))}
      </ul>
    </div>
  )
}

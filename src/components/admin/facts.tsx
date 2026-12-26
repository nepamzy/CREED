import type { ReactNode } from 'react'

/** Name and value pairs, one under the other. Pairs without a value are left out. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2.5">
      {rows
        .filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false)
        .map(([k, v], i) => (
          <div key={`${i}${k}`} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="text-right font-semibold [overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
    </dl>
  )
}

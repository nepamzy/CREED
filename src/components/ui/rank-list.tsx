import type { ReactNode } from 'react'

export type Rank = { name: string; value: number; shown: ReactNode; note?: ReactNode }

/** Things in order of size: the name, its number, and a thin line that shows it next to the biggest one. */
export function RankList({ rows, empty }: { rows: Rank[]; empty: string }) {
  if (rows.length === 0) return <p className="py-3 text-muted">{empty}</p>
  const top = Math.max(...rows.map((r) => r.value), 1)
  return (
    <ol className="space-y-3.5">
      {rows.map((r, i) => (
        <li key={r.name + i}>
          <p className="flex items-baseline justify-between gap-4">
            <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{r.name}</span>
            <span className="nums shrink-0 text-right">
              {r.shown}
              {r.note && <span className="ml-2 text-sm text-muted">{r.note}</span>}
            </span>
          </p>
          <svg
            aria-hidden="true"
            viewBox="0 0 100 2"
            preserveAspectRatio="none"
            className="mt-1.5 h-1.5 w-full rounded-full bg-surface"
          >
            <rect
              width={Math.max((r.value * 100) / top, 1)}
              height="2"
              className="fill-brand-700"
            />
          </svg>
        </li>
      ))}
    </ol>
  )
}

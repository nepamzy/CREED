import { actionWords } from '@/lib/staff-words'
import { lagosDateTime } from '@/lib/time'
import type { Change } from '@/server/modules/admin/queries'

/** Who changed what here, and why. */
export function Changes({ rows }: { rows: Change[] }) {
  if (rows.length === 0) return <p className="text-muted">Nothing has been changed yet.</p>
  return (
    <ol className="space-y-4">
      {rows.map((c, i) => (
        <li key={i} className="border-l-2 border-line pl-4">
          <p className="font-semibold">
            {c.status === 'suspended'
              ? 'Stopped'
              : c.status === 'approved'
                ? 'Opened'
                : actionWords(c.action)}
          </p>
          {c.reason && <p className="[overflow-wrap:anywhere]">{c.reason}</p>}
          <p className="text-sm text-muted">
            {c.by_name ? `${c.by_name}, ` : ''}
            {lagosDateTime(c.at)}
          </p>
        </li>
      ))}
    </ol>
  )
}

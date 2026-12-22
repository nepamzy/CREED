import type { Metadata } from 'next'
import { DataRequestForm } from '@/components/domain/engagement-forms'
import { Badge } from '@/components/ui/badge'
import { Card, PageHeader } from '@/components/ui/card'
import { lagosDate } from '@/lib/time'
import { myDataRequests } from '@/server/modules/engagement/queries'

export const metadata: Metadata = { title: 'Your data' }

const KIND: Record<string, string> = {
  access: 'A copy of your data',
  correction: 'A correction',
  deletion: 'Delete your data',
  closure: 'Close your account',
  other: 'Something else',
}
const STATUS: Record<string, [string, 'info' | 'success' | 'danger']> = {
  open: ['Sent', 'info'],
  in_progress: ['Being worked on', 'info'],
  completed: ['Done', 'success'],
  declined: ['Not possible', 'danger'],
}

export default async function DataRequests() {
  const rows = await myDataRequests()
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Your data"
        breadcrumbs={[{ label: 'Account', href: '/account' }, { label: 'Your data' }]}
      />
      <p className="mb-6 text-muted">
        Ask for a copy of what we keep about you, a correction, or to close your account. A person
        reads every request. We have to keep some records, such as payments; we tell you which.
      </p>
      <DataRequestForm />
      {rows.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-3 text-lg font-bold">What you asked for</h2>
          <ul className="space-y-3">
            {rows.map((r) => {
              const [label, tone] = STATUS[r.status] ?? [r.status, 'info']
              return (
                <li key={r.id}>
                  <Card>
                    <p className="flex flex-wrap items-center gap-2">
                      <b>{KIND[r.kind] ?? r.kind}</b>
                      <Badge tone={tone}>{label}</Badge>
                      <span className="text-sm text-muted">{lagosDate(r.created_at)}</span>
                    </p>
                    {r.response_note && <p className="mt-1">We said: {r.response_note}</p>}
                  </Card>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}

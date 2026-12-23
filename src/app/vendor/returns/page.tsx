import type { Metadata } from 'next'
import { ReturnReceivedForm } from '@/components/domain/support-forms'
import { Badge, type Tone } from '@/components/ui/badge'
import { Card, PageHeader } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/states'
import { listReturns } from '@/server/modules/support/queries'

export const metadata: Metadata = { title: 'Returns' }

const WORDS: Record<string, [string, Tone]> = {
  requested: ['We are deciding', 'neutral'],
  approved: ['On its way to you', 'warning'],
  received_by_vendor: ['You have it', 'success'],
  closed: ['Finished', 'neutral'],
}

export default async function ShopReturns() {
  const returns = (await listReturns())
    .filter((r) => r.status !== 'rejected')
    .sort((a, b) => Number(b.status === 'approved') - Number(a.status === 'approved'))
  return (
    <>
      <PageHeader title="Returns" subtitle="Items that customers send back to you." />
      {returns.length === 0 ? (
        <EmptyState icon="return" title="Nothing is coming back">
          When we approve a return, it shows here. You confirm it when the item arrives.
        </EmptyState>
      ) : (
        <div className="max-w-3xl space-y-4">
          {returns.map((r) => {
            const [label, tone] = WORDS[r.status] ?? [r.status.replaceAll('_', ' '), 'neutral']
            return (
              <Card key={r.id} role="group" aria-label={`Return for ${r.order_number}`}>
                <p className="flex flex-wrap items-center justify-between gap-2">
                  <span className="nums text-lg font-bold">{r.order_number}</span>
                  <Badge tone={tone}>{label}</Badge>
                </p>
                <p className="mt-1">{r.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
                {r.vendor_condition && (
                  <p className="mt-1 text-muted">You wrote: {r.vendor_condition}</p>
                )}
                {r.status === 'approved' && (
                  <div className="mt-4 border-t border-line pt-4">
                    <ReturnReceivedForm returnId={r.id} />
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      )}
    </>
  )
}

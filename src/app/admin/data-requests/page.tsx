import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { AnswerDataRequest, EraseAccount } from '@/components/admin/support-forms'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/ui/card'
import { Section } from '@/components/ui/section'
import { EmptyState } from '@/components/ui/states'
import { SettingRow } from '@/components/vendor/setting-row'
import { lagosDateTime } from '@/lib/time'
import { adminDataRequests, erasurePreview } from '@/server/modules/engagement/queries'

export const metadata: Metadata = { title: 'Questions about data' }

const KIND: Record<string, string> = {
  access: 'Wants to know what Creed has about them',
  correction: 'Wants something corrected',
  deletion: 'Wants their account erased',
  closure: 'Wants to close their account',
  other: 'Has a question about their data',
}
const NOW: Record<string, string> = {
  open: 'New',
  in_progress: 'You are working on it',
  completed: 'Done',
  declined: 'Not possible',
}
const STILL: Record<string, string> = {
  staff_account: 'they work for Creed',
  open_orders: 'an order is not finished',
  open_refunds: 'a refund is on its way',
  open_reports: 'a report is not closed',
  open_returns: 'a return is not finished',
  active_deliveries: 'they have a delivery',
  open_rider_issues: 'a problem on the road is open',
  owns_active_shop: 'they have an open shop',
  money_owed: 'Creed still owes them money',
}

export default async function DataRequests() {
  const rows = await adminDataRequests()
  const open = rows.filter((r) => ['open', 'in_progress'].includes(r.status))
  const past = rows.filter((r) => !open.includes(r))
  const wants = open.filter((r) => ['deletion', 'closure'].includes(r.kind) && !r.erased)
  const blocked = new Map(
    await Promise.all(wants.map(async (r) => [r.id, await erasurePreview(r.user_id)] as const)),
  )
  return (
    <>
      <PageHeader
        title="Questions about data"
        subtitle="People may ask what you keep about them, and have it corrected or erased. The law gives you 30 days to answer."
      />
      {open.length === 0 && (
        <EmptyState title="Nobody is waiting" icon="shield">
          Questions from the account page show here.
        </EmptyState>
      )}
      <ul className="grid grid-cols-1 gap-4">
        {open.map((r) => {
          const still = blocked.get(r.id)?.blockers ?? []
          return (
            <li key={r.id} className="rounded-[1.35rem] border border-line bg-card">
              <div className="space-y-2 p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="text-lg font-bold">{KIND[r.kind] ?? r.kind}</h2>
                  <Badge tone={r.status === 'open' ? 'warning' : 'info'}>
                    {NOW[r.status] ?? r.status}
                  </Badge>
                </div>
                <p className="text-sm text-muted">
                  <Link
                    href={`/admin/users/${r.user_id}`}
                    className="font-semibold text-brand-700 hover:underline"
                  >
                    {r.requester ?? 'The account'}
                  </Link>
                  , {lagosDateTime(r.created_at)}
                </p>
                {r.detail && <p className="[overflow-wrap:anywhere]">“{r.detail}”</p>}
              </div>
              {blocked.has(r.id) && (
                <div className="border-t border-line">
                  {still.length > 0 ? (
                    <p className="px-4 py-3 text-warning-700 sm:px-5">
                      The account cannot be erased yet, because{' '}
                      {still.map((b) => STILL[b] ?? b.replaceAll('_', ' ')).join(', and ')}.
                    </p>
                  ) : (
                    <SettingRow
                      id={`erase-${r.id}`}
                      icon="trash"
                      title="Erase the account"
                      value="Nothing is open any more, so you can"
                    >
                      <EraseAccount userId={r.user_id} requestId={r.id} />
                    </SettingRow>
                  )}
                </div>
              )}
              <div className="border-t border-line">
                <SettingRow
                  id={`answer-${r.id}`}
                  icon="mail"
                  title="Answer"
                  value="The person reads it in their account"
                >
                  <AnswerDataRequest key={r.status} requestId={r.id} status={r.status} />
                </SettingRow>
              </div>
            </li>
          )
        })}
      </ul>
      {past.length > 0 && (
        <Section id="past" title="Answered" className="mt-8">
          <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
            {past.map((r) => (
              <li key={r.id} className="border-line px-4 py-3 not-first:border-t sm:px-5">
                <p className="font-semibold">{KIND[r.kind] ?? r.kind}</p>
                <p className="text-sm text-muted [overflow-wrap:anywhere]">
                  {r.requester ?? 'An erased account'},{' '}
                  {lagosDateTime(r.handled_at ?? r.created_at)}
                  {r.response_note ? `. ${r.response_note}` : ''}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  )
}

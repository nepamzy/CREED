import type { Metadata } from 'next'
import { InviteFriend } from '@/components/shop/invite-friend'
import { PageHeader } from '@/components/ui/card'
import { cn } from '@/components/ui/cn'
import { formatNaira } from '@/lib/money'
import { siteUrl } from '@/lib/site'
import { lagosDate } from '@/lib/time'
import { myRewards, type CreditEntry } from '@/server/modules/customer/queries'

export const metadata: Metadata = { title: 'Store credit and invitations' }

const why = (e: CreditEntry) =>
  e.reason === 'friend_reward'
    ? 'A friend you invited got their first order'
    : e.reason === 'order_spent'
      ? `Used on ${e.order_number ?? 'an order'}`
      : e.reason === 'order_returned'
        ? `Back from ${e.order_number ?? 'an order'}`
        : (e.note ?? (e.reason === 'gift' ? 'A gift from Creed' : 'A correction'))

export default async function RewardsPage() {
  const r = await myRewards()
  const entries = r?.entries ?? []
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Store credit and invitations"
        breadcrumbs={[{ label: 'Account', href: '/account' }, { label: 'Store credit' }]}
      />
      <section aria-label="Your credit" className="rounded-[1.5rem] bg-cuke-100 p-6">
        <p>You have</p>
        <p className="display nums text-5xl font-bold">{formatNaira(r?.balance_kobo ?? 0)}</p>
        <p className="mt-2">
          {(r?.balance_kobo ?? 0) > 0
            ? 'Tick “Use my credit” at checkout and it comes off your bill.'
            : 'Credit comes off your bill at checkout. It never runs out.'}
        </p>
      </section>

      {r?.enabled && r.code && (
        <section aria-labelledby="invite-h" className="mt-8">
          <h2 id="invite-h" className="text-2xl font-bold">
            Give {formatNaira(r.give_kobo)}, get {formatNaira(r.get_kobo)}
          </h2>
          <p className="mb-4 mt-1 text-muted">
            Your friend gets {formatNaira(r.give_kobo)} off a first order of{' '}
            {formatNaira(r.min_order_kobo)} or more. When it is signed for, you get{' '}
            {formatNaira(r.get_kobo)} of credit.
          </p>
          <InviteFriend
            code={r.code}
            url={`${siteUrl()}/signup?ref=${r.code}`}
            give={formatNaira(r.give_kobo)}
          />
          {r.invited > 0 && (
            <p className="mt-3 font-semibold">
              {r.invited === 1 ? '1 friend has joined' : `${r.invited} friends have joined`}
              {r.rewarded > 0 && `, and you were thanked for ${r.rewarded}`}.
            </p>
          )}
        </section>
      )}

      <section aria-labelledby="history-h" className="mt-10">
        <h2 id="history-h" className="mb-2 text-lg font-bold">
          What came in and went out
        </h2>
        {entries.length === 0 ? (
          <p className="text-muted">Nothing yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {entries.map((e) => (
              <li key={e.id} className="flex items-baseline justify-between gap-4 py-3">
                <span>
                  <span className="block font-semibold">{why(e)}</span>
                  <span className="text-sm text-muted">{lagosDate(e.created_at)}</span>
                </span>
                <span className={cn('nums font-bold', e.amount_kobo > 0 && 'text-leaf-600')}>
                  {e.amount_kobo > 0 ? '+' : '−'}
                  {formatNaira(Math.abs(e.amount_kobo))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { notFound } from 'next/navigation'
import { Phone } from '@/components/admin/application-cards'
import { Changes } from '@/components/admin/changes'
import { Facts } from '@/components/admin/facts'
import { HoldMoney } from '@/components/admin/guard-desk'
import { CorrectPayForm } from '@/components/admin/pay-forms'
import { RiderPool, RiderStatus } from '@/components/admin/people-forms'
import { Badge } from '@/components/ui/badge'
import { ButtonLink } from '@/components/ui/button'
import { Card, PageHeader } from '@/components/ui/card'
import { Figures } from '@/components/ui/figures'
import { Section } from '@/components/ui/section'
import { OpenFromAddress } from '@/components/vendor/open-from-address'
import { SettingRow } from '@/components/vendor/setting-row'
import { formatNaira } from '@/lib/money'
import { VEHICLE_WORDS, releaseWords } from '@/lib/staff-words'
import { lagosDate, lagosDateTime, lagosTime } from '@/lib/time'
import { getRiderDetail } from '@/server/modules/admin/queries'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'

export const metadata: Metadata = { title: 'Rider' }

export default async function RiderPage({ params }: { params: Promise<{ id: string }> }) {
  const [r, me] = await Promise.all([getRiderDetail((await params).id), loadPrincipal()])
  if (!r) notFound()
  const admin = me.roles.includes('platform_admin')
  const stopped = r.status === 'suspended'
  const carrying = r.trips.filter((t) => t.status !== 'completed' && t.status !== 'released').length
  return (
    <>
      <OpenFromAddress />
      <PageHeader
        breadcrumbs={[{ label: 'Riders', href: '/admin/riders' }, { label: r.name }]}
        title={r.name}
        subtitle={
          [r.vehicle_type && (VEHICLE_WORDS[r.vehicle_type] ?? r.vehicle_type), r.plate, r.area]
            .filter(Boolean)
            .join(', ') || undefined
        }
        actions={
          <Badge tone={stopped ? 'danger' : carrying ? 'info' : r.working ? 'success' : 'neutral'}>
            {stopped
              ? 'Stopped'
              : carrying
                ? carrying === 1
                  ? 'Has a delivery'
                  : `Has ${carrying} deliveries`
                : r.working
                  ? `Working${r.working_since ? ` since ${lagosTime(r.working_since)}` : ''}`
                  : 'Off'}
          </Badge>
        }
      />
      <Figures
        items={[
          { label: 'Deliveries', value: r.deliveries },
          { label: 'Given back', value: r.given_back, note: 'taken, but not delivered' },
          ...(r.pay
            ? [
                { label: 'To pay now', value: formatNaira(r.pay.balance_kobo) },
                { label: 'Paid until now', value: formatNaira(r.pay.paid_kobo) },
              ]
            : []),
        ]}
      />
      <div className="grid grid-cols-1 gap-x-8 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div>
          <Section id="trips" title="Latest deliveries">
            {r.trips.length === 0 ? (
              <p className="rounded-[1.35rem] bg-surface px-4 py-8 text-center text-muted">
                No deliveries yet.
              </p>
            ) : (
              <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
                {r.trips.map((t, i) => (
                  <li key={t.order_id + i} className="border-line not-first:border-t">
                    <Link
                      href={`/admin/orders/${t.order_id}`}
                      className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-surface sm:px-5"
                    >
                      <span className="min-w-0">
                        <span className="nums block font-bold">{t.order_number}</span>
                        <span className="block text-sm text-muted">
                          {t.vendor_name}
                          {t.area ? ` to ${t.area}` : ''}, {lagosDateTime(t.at)}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        {t.status === 'completed' ? (
                          <span className="nums font-bold">
                            {t.earned_kobo === null ? 'Delivered' : formatNaira(t.earned_kobo)}
                          </span>
                        ) : t.status === 'released' ? (
                          <span className="text-sm text-muted">
                            {releaseWords(t.release_reason)}
                          </span>
                        ) : (
                          <Badge tone="info">Now</Badge>
                        )}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          {(admin || r.pay) && (
            <Section id="do" title="What you can do">
              <div className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
                {admin && !stopped && (
                  <SettingRow
                    id="pool"
                    icon="bike"
                    title="Who they ride for"
                    value={
                      r.in_pool
                        ? r.shop
                          ? `Creed and ${r.shop.name}`
                          : 'Creed'
                        : `Only ${r.shop?.name ?? 'their shop'}`
                    }
                  >
                    <div className="space-y-4">
                      <p>
                        {r.in_pool
                          ? `They get deliveries from every shop that uses Creed’s riders, and Creed pays them${r.shop ? ` for those. ${r.shop.name} pays them for its own` : ''}.`
                          : 'They came with a shop’s code. They only get that shop’s own deliveries, and the shop pays them.'}
                      </p>
                      {r.in_pool && !r.shop ? (
                        <p className="text-muted">
                          They do not belong to a shop. To stop their deliveries, use “Stop this
                          rider”.
                        </p>
                      ) : (
                        <RiderPool riderId={r.id} inPool={r.in_pool} />
                      )}
                    </div>
                  </SettingRow>
                )}
                {r.pay && (
                  <SettingRow
                    id="correct"
                    icon="naira"
                    title="Add or take off money"
                    value="A bonus, or a mistake put right"
                  >
                    <CorrectPayForm id={r.id} />
                  </SettingRow>
                )}
                {r.pay && (
                  <SettingRow
                    id="hold"
                    icon="shield"
                    title="Hold back their money"
                    value="When something about their deliveries looks wrong"
                  >
                    <HoldMoney riderId={r.id} />
                  </SettingRow>
                )}
                {admin && (
                  <SettingRow
                    id="status"
                    icon="lock"
                    title={stopped ? 'Let them ride again' : 'Stop this rider'}
                    value={stopped ? 'They cannot work now' : 'When customers or shops complain'}
                  >
                    <RiderStatus riderId={r.id} stopped={stopped} />
                  </SettingRow>
                )}
              </div>
            </Section>
          )}
        </div>
        <div className="space-y-6">
          <Card>
            <h2 className="mb-3 text-lg font-bold">Contact</h2>
            <Facts
              rows={[
                ['Phone', r.phone && <Phone key="p" n={r.phone} />],
                ['Email', r.email],
                [
                  'Shop',
                  r.shop && (
                    <Link
                      key="s"
                      href={`/admin/vendors/${r.shop.id}`}
                      className="text-brand-700 hover:underline"
                    >
                      {r.shop.name}
                    </Link>
                  ),
                ],
                ['Rides since', lagosDate(r.created_at)],
                [
                  'Account',
                  admin && (
                    <Link
                      key="a"
                      href={`/admin/users/${r.id}`}
                      className="text-brand-700 hover:underline"
                    >
                      See the account
                    </Link>
                  ),
                ],
              ]}
            />
          </Card>
          {r.pay && (
            <Card>
              <h2 className="mb-3 text-lg font-bold">Money</h2>
              <Facts
                rows={[
                  ['To pay now', formatNaira(r.pay.balance_kobo)],
                  ['Bank', r.pay.bank ? r.pay.bank.bank_name : 'No account yet'],
                  ['In the name of', r.pay.bank?.name],
                  ['Ends in', r.pay.bank?.last4],
                ]}
              />
              {r.pay.balance_kobo > 0 && (
                <ButtonLink
                  href="/admin/rider-pay"
                  variant="secondary"
                  size="sm"
                  className="mt-4 w-full"
                >
                  Pay this rider
                </ButtonLink>
              )}
            </Card>
          )}
          <Card>
            <h2 className="mb-3 text-lg font-bold">What was changed</h2>
            <Changes rows={r.changes} />
          </Card>
        </div>
      </div>
    </>
  )
}

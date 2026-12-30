import { shopInvitedBy } from '@/server/modules/vendors-and-catalogue/shop-codes'
import { shopPremises } from '@/server/modules/vendors-and-catalogue/premises'
import {
  decidePremisesAction,
  payFirstOnlyAction,
} from '@/server/modules/vendors-and-catalogue/premises-actions'
import { ConfirmAction } from '@/components/ui/confirm-action'
import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { notFound } from 'next/navigation'
import { Phone, ShopApplicationCard } from '@/components/admin/application-cards'
import { Changes } from '@/components/admin/changes'
import { Facts } from '@/components/admin/facts'
import { HoldMoney } from '@/components/admin/guard-desk'
import { OrderLines } from '@/components/admin/order-lines'
import { CommissionForm, ShopStatus } from '@/components/admin/people-forms'
import { UnlockVendorBankForm } from '@/components/admin/unlock-bank'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { ButtonLink } from '@/components/ui/button'
import { Card, PageHeader } from '@/components/ui/card'
import { Figures } from '@/components/ui/figures'
import { Section } from '@/components/ui/section'
import { OpenFromAddress } from '@/components/vendor/open-from-address'
import { SettingRow } from '@/components/vendor/setting-row'
import { formatNaira } from '@/lib/money'
import { withArea } from '@/lib/place-words'
import { lagosDate, lagosDateTime } from '@/lib/time'
import { getShopDetail, listApplications } from '@/server/modules/admin/queries'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'

export const metadata: Metadata = { title: 'Shop' }

export default async function ShopPage({ params }: { params: Promise<{ id: string }> }) {
  const [s, me] = await Promise.all([getShopDetail((await params).id), loadPrincipal()])
  if (!s) notFound()
  const admin = me.roles.includes('platform_admin')
  const premises = await shopPremises(s.id)
  const waiting =
    admin && s.status === 'pending'
      ? (await listApplications('pending'))?.shops.find((a) => a.vendor_id === s.id)
      : undefined
  const invitedBy = await shopInvitedBy(s.id)
  const rate = s.commission_bps ?? s.usual_commission_bps
  return (
    <>
      <OpenFromAddress />
      <PageHeader
        breadcrumbs={[{ label: 'Shops', href: '/admin/vendors' }, { label: s.name }]}
        title={s.name}
        subtitle={
          [withArea(s.place, s.area), invitedBy && `Invited by ${invitedBy}`]
            .filter(Boolean)
            .join('. ') || undefined
        }
        actions={
          <>
            <Badge
              tone={
                s.status === 'suspended' ? 'danger' : s.status === 'pending' ? 'warning' : 'success'
              }
            >
              {s.status === 'suspended'
                ? 'Closed by Creed'
                : s.status === 'pending'
                  ? 'Not open yet'
                  : s.temporarily_closed
                    ? 'Taking a break'
                    : s.open_now
                      ? 'Open now'
                      : 'Closed at this hour'}
            </Badge>
            {s.status === 'approved' && (
              <ButtonLink href={`/vendors/${s.slug}`} variant="secondary" size="sm">
                See it as a customer
              </ButtonLink>
            )}
          </>
        }
      />
      {s.status === 'suspended' && (
        <Alert tone="danger" title="Customers cannot see this shop" className="mb-6">
          {s.changes.find((c) => c.status === 'suspended')?.reason ?? 'It was closed by Creed.'}
        </Alert>
      )}
      {waiting && (
        <Section id="asks" title="This shop wants to open">
          <ShopApplicationCard a={waiting} />
        </Section>
      )}
      <Figures
        items={[
          ...(s.sales_30_kobo === null
            ? []
            : [{ label: 'Sales in 30 days', value: formatNaira(s.sales_30_kobo) }]),
          {
            label: 'Orders in 30 days',
            value: s.orders_30,
            note: s.declined_30 > 0 ? `${s.declined_30} declined` : undefined,
          },
          {
            label: 'Items on sale',
            value: s.items,
            href: `/admin/products?q=${encodeURIComponent(s.name)}`,
          },
          {
            label: 'Stars',
            value: s.rating_count > 0 ? Number(s.rating).toFixed(1) : 'None yet',
            note: `${s.followers} ${s.followers === 1 ? 'person follows' : 'people follow'} it`,
          },
        ]}
      />
      <div className="grid grid-cols-1 gap-x-8 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div>
          <Section id="orders" title="Latest orders">
            <OrderLines rows={s.recent} empty="No orders yet." />
          </Section>
          {admin && (
            <Section id="do" title="What you can do">
              <div className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
                <SettingRow
                  id="commission"
                  icon="coins"
                  title="Commission"
                  value={
                    s.commission_bps === null
                      ? `The usual ${rate / 100}%`
                      : `Its own rate, ${rate / 100}%`
                  }
                >
                  <CommissionForm
                    key={String(s.commission_bps)}
                    vendorId={s.id}
                    own={s.commission_bps}
                    usual={s.usual_commission_bps}
                  />
                </SettingRow>
                {s.pay && (
                  <SettingRow
                    id="bank"
                    icon="bank"
                    title="Bank account"
                    value={
                      s.pay.bank
                        ? `${s.pay.bank.bank_name}, ending in ${s.pay.bank.last4}`
                        : 'None yet'
                    }
                  >
                    {s.pay.bank ? (
                      <div className="space-y-4">
                        <p>
                          {s.pay.bank.name}, {s.pay.bank.bank_name}, ending in{' '}
                          <span className="nums font-bold">{s.pay.bank.last4}</span>
                        </p>
                        <p className="text-muted">
                          The owner can change it under Earnings with their password. Nothing is
                          paid into a new account at first, so that a thief cannot take the money
                          unseen. If you do not trust an account, call the owner, then clear it
                          here.
                        </p>
                        <UnlockVendorBankForm vendorId={s.id} />
                      </div>
                    ) : (
                      <p>The owner has not added a bank account yet.</p>
                    )}
                  </SettingRow>
                )}
                <SettingRow
                  id="hold"
                  icon="shield"
                  title="Hold back their money"
                  value="When something about their orders looks wrong"
                >
                  <HoldMoney vendorId={s.id} />
                </SettingRow>
                <SettingRow
                  id="status"
                  icon="lock"
                  title={s.status === 'suspended' ? 'Open the shop again' : 'Close the shop'}
                  value={
                    s.status === 'suspended'
                      ? 'It is closed by Creed now'
                      : 'When it breaks the rules or does not answer'
                  }
                >
                  {s.status === 'pending' ? (
                    <p>It is not open yet. Decide about its application above.</p>
                  ) : (
                    <ShopStatus vendorId={s.id} stopped={s.status === 'suspended'} />
                  )}
                </SettingRow>
              </div>
            </Section>
          )}
        </div>
        <div className="space-y-6">
          {s.pay && (
            <Card>
              <h2 className="mb-3 text-lg font-bold">Money</h2>
              <Facts
                rows={[
                  ['To pay now', formatNaira(s.pay.balance_kobo)],
                  ['Paid until now', formatNaira(s.pay.paid_kobo)],
                  ['Creed keeps', `${rate / 100}%`],
                ]}
              />
              {s.pay.balance_kobo > 0 && (
                <ButtonLink
                  href="/admin/shop-pay"
                  variant="secondary"
                  size="sm"
                  className="mt-4 w-full"
                >
                  Pay this shop
                </ButtonLink>
              )}
            </Card>
          )}
          <Card>
            <h2 className="mb-3 text-lg font-bold">Owner</h2>
            {s.owner ? (
              <Facts
                rows={[
                  [
                    'Name',
                    admin ? (
                      <Link
                        key="o"
                        href={`/admin/users/${s.owner.id}`}
                        className="text-brand-700 hover:underline"
                      >
                        {s.owner.name ?? s.owner.email}
                      </Link>
                    ) : (
                      (s.owner.name ?? s.owner.email)
                    ),
                  ],
                  ['Phone', s.phone && <Phone key="p" n={s.phone} />],
                  ['Email', s.owner.email],
                  [
                    'Signed in last',
                    s.owner.last_seen ? lagosDateTime(s.owner.last_seen) : 'Not yet',
                  ],
                ]}
              />
            ) : (
              <p className="text-muted">This shop has no owner any more.</p>
            )}
          </Card>
          <Card>
            <h2 className="mb-3 text-lg font-bold">The shop</h2>
            {s.description && <p className="mb-3">{s.description}</p>}
            <Facts
              rows={[
                ['Sells', s.categories.join(', ')],
                ['Delivers', s.delivery_by === 'shop' ? 'Itself' : 'With Creed’s riders'],
                [
                  'Its own fee',
                  s.delivery_by === 'shop' && s.delivery_fee_kobo !== null
                    ? formatNaira(s.delivery_fee_kobo)
                    : null,
                ],
                [
                  'Free delivery over',
                  s.free_delivery_over_kobo ? formatNaira(s.free_delivery_over_kobo) : null,
                ],
                ['Goes as far as', s.max_delivery_km ? `${s.max_delivery_km} km` : null],
                ['Time to pack', s.prep_minutes ? `${s.prep_minutes} minutes` : null],
                ['Pin on the map', s.has_pin ? 'Yes' : 'Not yet'],
                ['Its own riders', s.riders > 0 ? String(s.riders) : null],
                ['On Creed since', lagosDate(s.approved_at ?? s.created_at)],
              ]}
            />
          </Card>
          {premises && (
            <Card>
              <h2 className="mb-3 text-lg font-bold">Payment before delivery</h2>
              <Facts
                rows={[
                  ['Address', premises.address],
                  ['Shop number', premises.shop_number],
                  ['Needs first', `${premises.percent}%`],
                  ['Pay on delivery', premises.only ? 'Not offered' : 'Offered'],
                  [
                    'Now',
                    premises.approved_at
                      ? `On since ${lagosDate(premises.approved_at)}`
                      : 'Off until somebody has seen the shop',
                  ],
                ]}
              />
              {admin && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {premises.approved_at && (
                    <ConfirmAction
                      action={payFirstOnlyAction}
                      fields={{ vendorId: s.id, only: premises.only ? '0' : '1' }}
                      label={premises.only ? 'Offer pay on delivery again' : 'Payment first only'}
                      title={
                        premises.only ? 'Offer pay on delivery again?' : 'Take payment first only?'
                      }
                      description={
                        premises.only
                          ? 'Customers can choose to pay everything on delivery again.'
                          : `New orders from this shop must pay ${premises.percent}% before delivery. Other shops are not changed.`
                      }
                      confirmLabel={premises.only ? 'Offer it again' : 'Payment first only'}
                    />
                  )}
                  <ConfirmAction
                    action={decidePremisesAction}
                    fields={{ vendorId: s.id, allow: premises.approved_at ? '0' : '1' }}
                    label={premises.approved_at ? 'Turn it off' : 'We saw the shop: turn it on'}
                    title={
                      premises.approved_at
                        ? 'Stop payment before delivery?'
                        : 'Allow payment before delivery?'
                    }
                    description={
                      premises.approved_at
                        ? 'New orders from this shop are paid on delivery again.'
                        : 'Only after somebody from Creed has been to this address and the shop is there.'
                    }
                    confirmLabel={premises.approved_at ? 'Turn it off' : 'Turn it on'}
                  />
                </div>
              )}
            </Card>
          )}
          <Card>
            <h2 className="mb-3 text-lg font-bold">What was changed</h2>
            <Changes rows={s.changes} />
          </Card>
        </div>
      </div>
    </>
  )
}

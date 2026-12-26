import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { notFound } from 'next/navigation'
import { Phone } from '@/components/admin/application-cards'
import { Facts } from '@/components/admin/facts'
import { OrderLines } from '@/components/admin/order-lines'
import { CreditForm, GiveRoleForm, SuspendUser, TakeRole } from '@/components/admin/people-forms'
import { Alert } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, PageHeader } from '@/components/ui/card'
import { Figures } from '@/components/ui/figures'
import { Section } from '@/components/ui/section'
import { SettingRow } from '@/components/vendor/setting-row'
import { formatNaira } from '@/lib/money'
import { ROLE_WORDS, STAFF_ROLES } from '@/lib/staff-words'
import { lagosDate, lagosDateTime } from '@/lib/time'
import { userDetail } from '@/server/modules/admin/queries'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { readField } from '@/server/security/field-crypto'

export const metadata: Metadata = { title: 'User' }

const CREDIT_WORDS: Record<string, string> = {
  friend_reward: 'Invited a friend',
  order_spent: 'Used for an order',
  order_returned: 'Back from an order',
  gift: 'A gift from Creed',
  correction: 'Corrected by Creed',
}

export default async function UserPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [u, me] = await Promise.all([userDetail(id), loadPrincipal()])
  if (!u) notFound()
  const name = u.full_name || u.display_name || u.email
  const staff = STAFF_ROLES.filter((r) => u.roles.includes(r.role))
  const self = me?.userId === u.id
  const shops = !u.vendor && !u.rider_status
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Users', href: '/admin/users' }, { label: name }]}
        title={name}
        subtitle={u.email}
        actions={
          <>
            {u.suspended && <Badge tone="danger">Closed</Badge>}
            {(u.roles.length > 1 ? u.roles.filter((r) => r !== 'customer') : u.roles).map((r) => (
              <Badge key={r} tone={staff.some((s) => s.role === r) ? 'brand' : 'neutral'}>
                {ROLE_WORDS[r] ?? r}
              </Badge>
            ))}
          </>
        }
      />
      {u.suspended && (
        <Alert
          tone="danger"
          title={u.lock?.by_guard ? 'The guard locked this account' : 'This account is closed'}
          className="mb-6"
        >
          {u.lock ? `${u.lock.reason}. ` : ''}
          The person cannot sign in
          {u.lock?.until ? ` before ${lagosDateTime(u.lock.until)}` : ''}.
        </Alert>
      )}
      {shops && (
        <Figures
          items={[
            { label: 'Orders', value: u.orders_as_customer },
            { label: 'Spent', value: formatNaira(u.spent_kobo) },
            { label: 'Credit to spend', value: formatNaira(u.credit_kobo) },
          ]}
        />
      )}
      <div className="grid grid-cols-1 gap-x-8 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div>
          {shops && (
            <Section id="orders" title="Latest orders">
              <OrderLines rows={u.recent} empty="They have not ordered yet." />
            </Section>
          )}
          <Section id="do" title="What you can do">
            <div className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
              {shops && (
                <SettingRow
                  id="credit"
                  icon="gift"
                  title="Give credit"
                  value="Money they can spend in any shop"
                >
                  <CreditForm userId={u.id} />
                </SettingRow>
              )}
              {!self && shops && (
                <SettingRow
                  id="role"
                  icon="key"
                  title="Let them help run Creed"
                  value={staff.length ? staff.map((s) => s.name).join(', ') : 'No role yet'}
                >
                  <div className="space-y-5">
                    {staff.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {staff.map((s) => (
                          <TakeRole
                            key={s.role}
                            userId={u.id}
                            role={s.role}
                            name={s.name}
                            who={name}
                          />
                        ))}
                      </div>
                    )}
                    <GiveRoleForm email={u.email} />
                  </div>
                </SettingRow>
              )}
              <SettingRow
                id="account"
                icon="lock"
                title={u.suspended ? 'Open the account again' : 'Close the account'}
                value={u.suspended ? 'They cannot sign in now' : 'They are signed out at once'}
              >
                {self ? (
                  <p>You cannot close your own account here.</p>
                ) : staff.length > 0 ? (
                  <p>They work for Creed. Take the role away first.</p>
                ) : (
                  <SuspendUser userId={u.id} suspended={u.suspended} />
                )}
              </SettingRow>
            </div>
          </Section>
        </div>
        <div className="space-y-6">
          <Card>
            <h2 className="mb-3 text-lg font-bold">Contact</h2>
            <Facts
              rows={[
                ['Name', u.full_name ?? u.display_name],
                ['Phone', u.phone_cipher && <Phone key="p" n={readField(u.phone_cipher)} />],
                ['Email', u.email_confirmed ? 'Confirmed' : 'Not confirmed yet'],
                ['Joined', lagosDate(u.created_at)],
                [
                  'Signed in last',
                  u.last_sign_in_at ? lagosDateTime(u.last_sign_in_at) : 'Not yet',
                ],
                [
                  'Shop',
                  u.vendor && (
                    <Link
                      key="v"
                      href={`/admin/vendors/${u.vendor.id}`}
                      className="text-brand-700 hover:underline"
                    >
                      {u.vendor.name}
                    </Link>
                  ),
                ],
                [
                  'Rider',
                  u.rider_status && (
                    <Link
                      key="r"
                      href={`/admin/riders/${u.id}`}
                      className="text-brand-700 hover:underline"
                    >
                      Open the rider’s page
                    </Link>
                  ),
                ],
                [
                  'Authenticator app',
                  staff.length > 0 ? (u.has_authenticator ? 'Set up' : 'Not set up yet') : null,
                ],
              ]}
            />
          </Card>
          {u.other_accounts.length > 0 && (
            <Card>
              <h2 className="text-lg font-bold">Perhaps the same person</h2>
              <p className="mb-3 mt-1 text-muted">
                Opened on the same phone, or with the same number. A family can share a phone, so
                ask before you close one.
              </p>
              <ul className="space-y-2">
                {u.other_accounts.map((a) => (
                  <li key={a.id} className="flex items-baseline justify-between gap-3">
                    <Link
                      href={`/admin/users/${a.id}`}
                      className="min-w-0 font-semibold text-brand-700 [overflow-wrap:anywhere] hover:underline"
                    >
                      {a.name ?? a.email}
                    </Link>
                    {a.locked && <Badge tone="danger">Closed</Badge>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {u.devices.length > 0 && (
            <Card>
              <h2 className="mb-3 text-lg font-bold">Phones and computers</h2>
              <Facts rows={u.devices.map((d) => [d.name, `last on ${lagosDate(d.last_at)}`])} />
            </Card>
          )}
          {u.credits.length > 0 && (
            <Card>
              <h2 className="mb-3 text-lg font-bold">Credit</h2>
              <ul className="space-y-3">
                {u.credits.map((c, i) => (
                  <li key={i} className="flex items-baseline justify-between gap-4">
                    <span className="min-w-0">
                      <span className="block font-semibold">
                        {CREDIT_WORDS[c.reason] ?? 'Credit'}
                      </span>
                      <span className="block text-sm text-muted [overflow-wrap:anywhere]">
                        {lagosDate(c.created_at)}
                        {c.note ? `. ${c.note}` : ''}
                      </span>
                    </span>
                    <span className="nums shrink-0 font-bold">
                      {c.amount_kobo < 0
                        ? `−${formatNaira(-c.amount_kobo)}`
                        : formatNaira(c.amount_kobo)}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  )
}

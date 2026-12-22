import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { JoinShopForm } from '@/components/domain/join-shop-form'
import { RiderApplicationForm } from '@/components/domain/rider-application-form'
import { PageHeader } from '@/components/ui/card'
import { Icon } from '@/components/ui/icons'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { profileDetails } from '@/server/modules/identity-and-access/identity'
import { vehicleLabel } from '@/server/modules/riders/rider-details'
import { startRiderFromSignup } from '@/server/modules/riders/rider-from-signup'
import { listAreas } from '@/server/modules/shop/queries'

export const metadata: Metadata = { title: 'Ride with Creed' }

/** For someone with an account who wants to deliver: for every shop on Creed, or for one shop that gave them its code. */
export default async function RiderApply() {
  const sb = await createSupabaseServerClient()
  const { data: auth } = await sb.auth.getUser()
  const me = auth.user
  // An application made while signing up that was cut off is finished here.
  if (me && (await startRiderFromSignup(me)) === 'joined') redirect('/rider')
  const [{ data: apps }, areas, person] = await Promise.all([
    sb
      .from('rider_applications')
      .select('id, status, decision_reason, vehicle_type, plate, created_at')
      .order('created_at', { ascending: false })
      .limit(1),
    listAreas(),
    me ? profileDetails(me.id) : null,
  ])
  const last = apps?.[0]
  const who = person ?? { fullName: '', phone: '' }
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        breadcrumbs={[{ label: 'Account', href: '/account' }, { label: 'Ride with Creed' }]}
        title={last?.status === 'pending' ? 'Your application is in' : 'Ride with Creed'}
        subtitle={
          last?.status === 'pending'
            ? undefined
            : 'Tell us how you ride and where. Creed checks every rider before the first delivery.'
        }
      />
      {last?.status === 'pending' ? (
        <div className="rounded-[1.4rem] bg-cuke-100 px-6 py-6">
          <p className="flex items-center gap-3 text-lg font-bold">
            <Icon name="clock" /> Creed is checking it now.
          </p>
          <p className="mt-2">
            {vehicleLabel(last.vehicle_type) ?? 'Rider'}
            {last.plate ? `, plate ${last.plate}` : ''}. We send you a message as soon as you can
            start, and we may call you first.
          </p>
        </div>
      ) : (
        <>
          {last?.status === 'rejected' && (
            <p className="mb-6 rounded-2xl bg-danger-50 px-4 py-3 text-danger-800">
              <strong>Your last application was not approved.</strong>{' '}
              {last.decision_reason ?? 'You can correct your details and send it again.'}
            </p>
          )}
          <RiderApplicationForm areas={areas} person={who} />
        </>
      )}
      <section aria-labelledby="shop-code-h" className="mt-12 border-t border-line pt-8">
        <h2 id="shop-code-h" className="text-xl font-bold">
          Do you ride for one shop?
        </h2>
        <p className="mb-5 mt-1 text-muted">
          Ask the shop for its code. You start at once and only get that shop’s orders.
        </p>
        <JoinShopForm person={who} />
      </section>
    </div>
  )
}

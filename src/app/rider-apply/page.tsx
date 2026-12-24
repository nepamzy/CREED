import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { JoinShopForm } from '@/components/domain/join-shop-form'
import { PageHeader } from '@/components/ui/card'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { profileDetails } from '@/server/modules/identity-and-access/identity'
import { startRiderFromSignup } from '@/server/modules/riders/rider-from-signup'

export const metadata: Metadata = { title: 'Ride with Creed' }

/** For someone with an account who wants to deliver for a shop that gave them its code. */
export default async function RiderApply() {
  const sb = await createSupabaseServerClient()
  const { data: auth } = await sb.auth.getUser()
  const me = auth.user
  // An application made while signing up that was cut off is finished here.
  if (me && (await startRiderFromSignup(me)) === 'joined') redirect('/rider')
  const person = me ? await profileDetails(me.id) : null
  const who = person ?? { fullName: '', phone: '' }
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        breadcrumbs={[{ label: 'Account', href: '/account' }, { label: 'Ride with Creed' }]}
        title="Ride for a shop"
        subtitle="Ask the shop for its code. You start at once and get that shop’s orders."
      />
      <JoinShopForm person={who} />
    </div>
  )
}

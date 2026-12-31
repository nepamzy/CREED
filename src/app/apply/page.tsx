import { codeOwner } from '@/server/modules/vendors-and-catalogue/shop-codes'
import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { ApplicationForm } from '@/components/domain/application-form'
import { HowToVideo } from '@/components/domain/how-to-video'
import { Badge } from '@/components/ui/badge'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { percent } from '@/lib/trip-price'
import { profileDetails } from '@/server/modules/identity-and-access/identity'
import { facts, listAreas, listCategories } from '@/server/modules/shop/queries'
import type { ShopDetails } from '@/server/modules/vendors-and-catalogue/shop-details'
import { startShopFromSignup } from '@/server/modules/vendors-and-catalogue/shop-from-signup'

export const metadata: Metadata = { title: 'Open your shop' }

/** For someone with an account who wants to sell. A new person does the same on /sell, together with opening the account. */
export default async function ApplyPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>
}) {
  const code = String((await searchParams).code ?? '')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 20)
  const invitedBy = code ? await codeOwner(code) : null
  const sb = await createSupabaseServerClient()
  const { data: auth } = await sb.auth.getUser()
  const me = auth.user
  // Someone who applied while signing up but whose application was cut off: finish it from the details they gave.
  if (me && (await startShopFromSignup(me)) === 'created') redirect('/shop-applied')
  const [{ data: apps }, categories, areas, f, person] = await Promise.all([
    sb
      .from('vendor_applications')
      .select('id, business_name, status, decision_reason, created_at')
      .order('created_at', { ascending: false })
      .limit(5),
    listCategories(),
    listAreas(),
    facts(),
    me ? profileDetails(me.id) : null,
  ])
  const pending = (apps ?? []).find((a) => a.status === 'pending')
  const past = (apps ?? []).filter((a) => a.status !== 'pending')
  const draft = me?.user_metadata?.shop as Partial<ShopDetails> | null | undefined
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        breadcrumbs={[{ label: 'Account', href: '/account' }, { label: 'Open your shop' }]}
        title="Open your shop"
        subtitle="Describe your shop. You can set it up straight away, and customers see it once Creed has checked it."
      />
      {past.length > 0 && (
        <ul className="mb-8 space-y-3">
          {past.map((a) => (
            <li key={a.id} className="rounded-2xl bg-surface px-4 py-3">
              <p className="flex flex-wrap items-center gap-2 font-bold">
                {a.business_name}
                <Badge tone={a.status === 'approved' ? 'success' : 'danger'}>
                  {a.status === 'approved' ? 'Approved' : 'Not approved'}
                </Badge>
              </p>
              {a.decision_reason && <p className="mt-0.5 text-muted">{a.decision_reason}</p>}
            </li>
          ))}
        </ul>
      )}
      {pending ? (
        <>
          <div className="rounded-[1.4rem] bg-cuke-100 px-6 py-6">
            <p className="text-lg font-bold">{pending.business_name} is waiting for our check.</p>
            <p className="mt-1">You can add your items, prices and opening hours already.</p>
            <ButtonLink href="/vendor" size="lg" className="mt-4">
              Set up my shop
            </ButtonLink>
          </div>
          <HowToVideo who="shop" className="mt-6" />
        </>
      ) : (
        <ApplicationForm
          categories={categories}
          areas={areas}
          commission={percent(f?.commission_bps ?? 500)}
          person={person ?? { fullName: '', phone: '' }}
          start={draft ?? undefined}
          code={code}
          invitedBy={invitedBy}
        />
      )}
    </div>
  )
}

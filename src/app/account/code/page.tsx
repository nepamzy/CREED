import type { Metadata } from 'next'
import { ActionForm } from '@/components/forms/action-form'
import { PageHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/fields'
import { serverEnv } from '@/lib/env'
import { answer } from '@/server/modules/shared/answer'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { lagosDateTime } from '@/lib/time'
import { enforceRoutePolicy } from '@/server/modules/identity-and-access/guard'
import { chooseShopCodeAction } from '@/server/modules/vendors-and-catalogue/shop-code-actions'

export const metadata: Metadata = { title: 'Your code for shops' }

type Mine = { code: string | null; shops: { name: string; status: string; at: string }[] }

const STATUS: Record<string, string> = {
  pending: 'Waiting for approval',
  approved: 'Open on Creed',
}

export default async function ShopCodePage() {
  await enforceRoutePolicy('/account/code')
  const sb = await createSupabaseServerClient()
  const mine = answer<Mine>(await sb.rpc('my_shop_code'), 'your code') ?? { code: null, shops: [] }
  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <PageHeader
        title="Your code for shops"
        subtitle="Give it to a shop. When they open with it, they show here."
      />
      {mine.code && (
        <section className="rounded-[1.35rem] bg-cuke-400 p-5">
          <p className="display text-2xl font-bold [overflow-wrap:anywhere]">{mine.code}</p>
          <p className="mt-2 [overflow-wrap:anywhere]">
            Or send this link: {new URL(`/sell?code=${mine.code}`, serverEnv().SITE_URL).href}
          </p>
        </section>
      )}
      {mine.shops.length === 0 && (
        <ActionForm action={chooseShopCodeAction} submitLabel="Save my code">
          <Input
            label={mine.code ? 'Change your code' : 'Choose your code'}
            name="code"
            required
            maxLength={40}
            hint="Your shop’s name, your own name, or any word. Letters and figures."
          />
        </ActionForm>
      )}
      <section>
        <h2 className="mb-3 text-lg font-bold">Shops you brought</h2>
        {mine.shops.length === 0 ? (
          <p className="text-muted">None yet. Send your code to a shop you know.</p>
        ) : (
          <ul className="space-y-2">
            {mine.shops.map((s) => (
              <li key={`${s.name}-${s.at}`} className="rounded-2xl border border-line px-4 py-3">
                <p className="font-bold">{s.name}</p>
                <p className="text-sm text-muted">
                  {STATUS[s.status] ?? 'Not approved'}, {lagosDateTime(s.at)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

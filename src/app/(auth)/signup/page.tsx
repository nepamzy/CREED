import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { SignUpForm } from '@/components/auth/sign-up-form'
import { Icon } from '@/components/ui/icons'
import { formatNaira } from '@/lib/money'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { safeNextPath } from '@/server/modules/identity-and-access/policy'
import { parseFriendCode } from '@/server/modules/identity-and-access/signup-details'
import { INVITE_TOKEN } from '@/server/modules/vendor-invites/invites'
import { facts, friendOf } from '@/server/modules/shop/queries'

export const metadata: Metadata = {
  title: 'Open an account',
  description: 'Open a free Creed account and buy from shops across Kaduna.',
  alternates: { canonical: '/signup' },
}

/** The customer's door. Shops and riders have their own pages, linked at the bottom. */
export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; ref?: string; invite?: string }>
}) {
  const sp = await searchParams
  // a shop's invitation link from before the shops had their own page
  if (sp.invite && INVITE_TOKEN.test(sp.invite)) redirect(`/sell?invite=${sp.invite}`)
  const next = safeNextPath(sp.next)
  const who = await loadPrincipal()
  if (who.authenticated) redirect(next)
  const code = parseFriendCode(sp.ref ?? '')
  const [f, friend] = await Promise.all([facts(), code ? friendOf(code) : null])
  const buying = next.startsWith('/checkout') || next.startsWith('/cart')
  return (
    <>
      <h1 className="text-2xl font-bold sm:text-3xl">Open your account</h1>
      <p className="mt-2 text-muted">
        {buying
          ? 'Your cart is saved. This takes a minute, then you go straight back to it.'
          : 'It is free and takes a minute.'}
      </p>
      {friend && (
        <p className="on-petal mt-5 flex items-start gap-3 rounded-2xl bg-brand-50 px-4 py-3.5">
          <Icon name="gift" className="mt-0.5 shrink-0 text-brand-700" />
          <span>
            <strong>
              {friend.from ? `${friend.from} invited you.` : 'A friend invited you.'}
            </strong>{' '}
            Get {formatNaira(friend.give_kobo)} off your first order of{' '}
            {formatNaira(friend.min_order_kobo)} or more.
          </span>
        </p>
      )}
      <div className="mt-7">
        <SignUpForm
          next={next}
          friend={friend && code ? code : undefined}
          referrals={Boolean(f?.referral)}
        />
      </div>
      <ul className="mt-8 grid grid-cols-2 gap-3 border-t border-line pt-6">
        {(
          [
            ['/sell', 'store', 'Open a shop'],
            ['/ride', 'bike', 'Become a rider'],
          ] as const
        ).map(([href, icon, label]) => (
          <li key={href}>
            <Link
              href={href}
              className="touch-target flex items-center justify-center gap-2 rounded-[var(--radius-control)] bg-surface px-3 text-center font-bold hover:bg-neutral-100"
            >
              <Icon name={icon} className="text-brand-700" /> {label}
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}

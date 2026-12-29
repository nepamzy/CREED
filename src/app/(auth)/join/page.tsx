import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import Link from '@/components/ui/link'
import { Icon } from '@/components/ui/icons'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'

export const metadata: Metadata = {
  title: 'Create account',
  description: 'Choose the account you want on Creed: customer, shop or rider.',
  alternates: { canonical: '/join' },
}

const DOORS = [
  ['/signup', 'bag', 'Customer', 'Buy from shops across Kaduna.'],
  ['/sell', 'store', 'Shop', 'Sell your things on Creed.'],
  ['/ride', 'bike', 'Rider', 'Deliver for a shop. You need the code the shop gives you.'],
] as const

/** Where "Create account" leads: the person says what they came to do before anything is asked of them. */
export default async function JoinPage() {
  if ((await loadPrincipal()).authenticated) redirect('/')
  return (
    <>
      <h1 className="text-2xl font-bold sm:text-3xl">Create account</h1>
      <p className="mt-2 text-muted">Which one are you?</p>
      <ul className="mt-7 grid grid-cols-1 gap-3">
        {DOORS.map(([href, icon, label, text]) => (
          <li key={href}>
            <Link
              href={href}
              className="touch-target flex items-center gap-4 rounded-[1.35rem] border border-line bg-card p-4 hover:bg-surface"
            >
              <span className="grid size-12 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700">
                <Icon name={icon} />
              </span>
              <span>
                <span className="block text-lg font-bold">{label}</span>
                <span className="block text-muted">{text}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-8 border-t border-line pt-5 text-center text-muted">
        Already have an account?{' '}
        <Link className="font-semibold text-brand-700 underline" href="/login">
          Sign in
        </Link>
      </p>
    </>
  )
}

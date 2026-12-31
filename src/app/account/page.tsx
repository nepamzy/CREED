import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { ActionButton } from '@/components/forms/action-button'
import { LinkList, type LinkRow } from '@/components/shop/link-list'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { formatNaira } from '@/lib/money'
import { myProfile, myRewards } from '@/server/modules/customer/queries'
import { signOutAction } from '@/server/modules/identity-and-access/actions'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { experienceOf, mayShop } from '@/server/modules/identity-and-access/policy'
import { answerTeamInviteAction } from '@/server/modules/vendors-and-catalogue/team-actions'
import { myTeamInvites } from '@/server/modules/vendors-and-catalogue/team-invites'

export const metadata: Metadata = { title: 'My account' }

const WORK: Record<'vendor' | 'rider' | 'admin', { title: string; rows: LinkRow[] }> = {
  vendor: {
    title: 'Your shop',
    rows: [
      {
        href: '/vendor/profile',
        icon: 'store',
        title: 'My shop',
        text: 'Name, hours, delivery and pictures',
      },
      {
        href: '/vendor/earnings',
        icon: 'naira',
        title: 'Earnings',
        text: 'What you sold and what we owe you',
      },
      { href: '/vendor/help', icon: 'help', title: 'Help for shops' },
    ],
  },
  rider: {
    title: 'Your work',
    rows: [
      {
        href: '/rider/payments',
        icon: 'naira',
        title: 'My pay',
        text: 'What you earned and what was paid',
      },
      { href: '/rider/history', icon: 'clock', title: 'Past deliveries' },
      {
        href: '/rider/profile',
        icon: 'bike',
        title: 'Rider profile',
        text: 'Your vehicle and area',
      },
    ],
  },
  admin: {
    title: 'Administration',
    rows: [
      { href: '/admin', icon: 'home', title: 'Today' },
      {
        href: '/admin/audit',
        icon: 'clipboard',
        title: 'Record of changes',
        text: 'Who did what, and when',
      },
    ],
  },
}

export default async function AccountPage() {
  const [who, profile] = await Promise.all([loadPrincipal(), myProfile()])
  const experience = experienceOf(who)
  const customer = experience === 'customer'
  // a shop buys too, so it gets the shopping rows under its own
  const buys = experience === 'vendor' && mayShop(who)
  const [rewards, asked] =
    customer || buys ? await Promise.all([myRewards(), myTeamInvites()]) : [null, []]
  const you: LinkRow[] = [
    { href: '/account/profile', icon: 'user', title: 'Name, phone and birthday' },
    {
      href: '/notifications',
      icon: 'bell',
      title: 'Notifications',
      text: 'What happened, and what we email you',
    },
    {
      href: '/account/phone',
      icon: 'phone',
      title: 'Alerts and the app',
      text: 'Get a buzz when an order moves',
    },
    { href: '/account/security', icon: 'shield', title: 'Password and security' },
    {
      href: '/account/data-requests',
      icon: 'database',
      title: 'Your data',
      text: 'Get a copy, or close your account',
    },
  ]
  const shopping: LinkRow[] = [
    {
      href: '/orders',
      icon: 'package',
      title: 'My orders',
      text: 'Follow, pay, collect or order again',
    },
    {
      href: '/account/wishlist',
      icon: 'heart',
      title: 'Saved',
      text: 'Items you kept and shops you follow',
    },
    { href: '/account/addresses', icon: 'pin', title: 'My addresses' },
    {
      href: '/account/rewards',
      icon: 'gift',
      title: 'Store credit and invitations',
      text: rewards?.enabled
        ? `Invite a friend and get ${formatNaira(rewards.get_kobo)}`
        : undefined,
      value: rewards && rewards.balance_kobo > 0 ? formatNaira(rewards.balance_kobo) : undefined,
    },
    { href: '/cases', icon: 'help', title: 'Problems you reported' },
    {
      href: '/account/code',
      icon: 'store',
      title: 'Your code for shops',
      text: 'See the shops you brought to Creed',
    },
  ]
  const name = profile.displayName ?? 'Add your name'
  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <header className="flex items-center gap-4">
        <span
          aria-hidden="true"
          className="display grid size-16 shrink-0 place-items-center rounded-full bg-cuke-400 text-2xl font-bold"
        >
          {(profile.displayName ?? profile.email ?? '?').trim()[0]?.toUpperCase()}
        </span>
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold sm:text-3xl">{name}</h1>
          <p className="truncate text-muted">{profile.email}</p>
        </div>
      </header>
      {asked.map((i) => (
        <section key={i.id} className="rounded-[1.35rem] bg-cuke-400 p-5">
          <h2 className="text-lg font-bold">{i.shop} asks you to help in the shop</h2>
          <p className="mt-1">
            You would see its orders and items and hand parcels over. This account then works for
            the shop, and you can still buy with it.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <ActionButton
              action={answerTeamInviteAction}
              fields={{ id: i.id, answer: 'yes' }}
              label="Yes, join"
              variant="primary"
            />
            <ActionButton
              action={answerTeamInviteAction}
              fields={{ id: i.id, answer: 'no' }}
              label="No, thanks"
            />
          </div>
        </section>
      ))}
      {customer && !profile.birthday && (
        <Link
          href="/account/profile"
          className="flex items-center gap-3 rounded-[1.35rem] bg-brand-50 px-4 py-3.5 font-semibold hover:bg-brand-100"
        >
          <Icon name="gift" size={26} className="shrink-0 text-brand-700" />
          <span className="flex-1">Tell us your birthday</span>
          <Icon name="chevron-right" size={20} className="text-muted" />
        </Link>
      )}
      <LinkList
        title={customer ? 'Your shopping' : WORK[experience as keyof typeof WORK]?.title}
        rows={customer ? shopping : (WORK[experience as keyof typeof WORK]?.rows ?? [])}
      />
      {buys && <LinkList title="Your shopping" rows={shopping} />}
      <LinkList title="You" rows={you} />
      <form action={signOutAction}>
        <Button type="submit" variant="secondary" size="lg" className="w-full">
          <Icon name="logout" size={20} /> Sign out
        </Button>
      </form>
    </div>
  )
}

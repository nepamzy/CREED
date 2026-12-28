import type { Metadata } from 'next'
import { HowToVideo } from '@/components/domain/how-to-video'
import { Wrap } from '@/components/shells/store-shell'
import { ButtonLink } from '@/components/ui/button'
import { Icon, type IconName } from '@/components/ui/icons'

export const metadata: Metadata = {
  title: 'Your shop is ready to set up',
  robots: { index: false },
}
export const dynamic = 'force-dynamic'

const TODO: { icon: IconName; name: string; text: string }[] = [
  {
    icon: 'bag',
    name: 'Your items',
    text: 'Pick common ones from our list with photos, or add your own.',
  },
  { icon: 'clock', name: 'Opening hours', text: 'So customers know when you can take an order.' },
  { icon: 'bank', name: 'Your bank account', text: 'Without it we cannot send you your money.' },
  {
    icon: 'camera',
    name: 'A banner',
    text: 'The first thing people see when they open your shop.',
  },
]

/** The application is in and the shop is theirs to fill, straight after the email was confirmed. */
export default function ShopApplied() {
  return (
    <Wrap className="py-10 lg:py-16">
      <div className="mx-auto max-w-2xl">
        <h1 className="max-w-[16ch] text-3xl font-extrabold leading-tight sm:text-[2.6rem]">
          Your shop is ready to set up.
        </h1>
        <p className="mt-3 text-lg text-muted">
          We have your application. Customers see your shop as soon as Creed has checked it, so fill
          it now and you are ready to sell that day.
        </p>
        <ul className="mt-8 grid grid-cols-1 gap-x-8 gap-y-6 sm:grid-cols-2">
          {TODO.map((t) => (
            <li key={t.name} className="flex gap-4">
              <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-cuke-400">
                <Icon name={t.icon} size={24} />
              </span>
              <div>
                <h2 className="font-sans font-bold">{t.name}</h2>
                <p className="text-muted">{t.text}</p>
              </div>
            </li>
          ))}
        </ul>
        <ButtonLink href="/vendor" size="lg" className="mt-9">
          Set up my shop
        </ButtonLink>
        <HowToVideo who="shop" className="mt-10" />
      </div>
    </Wrap>
  )
}

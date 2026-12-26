import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { ButtonLink } from '@/components/ui/button'
import { Card, PageHeader } from '@/components/ui/card'
import { Section } from '@/components/ui/section'
import { facts } from '@/server/modules/shop/queries'
import { shopMoney } from '@/server/modules/vendors-and-catalogue/shop-desk'
import { getMyVendor } from '@/server/modules/vendors-and-catalogue/vendor-queries'

export const metadata: Metadata = { title: 'Help for shops' }

const STEPS: [string, string][] = [
  [
    'An order comes in',
    'Your phone rings and the order stands at the top of Orders. Paid orders say so. When a customer pays at the door, the rider only hands over after the money is in.',
  ],
  [
    'You accept and pack',
    'Accept fast: customers who wait buy elsewhere next time. Tap “Ready” when it is packed.',
  ],
  [
    'A rider or the customer collects',
    'Check the name on the Handover page. They sign on your phone or scan a code, so everybody knows who has the parcel.',
  ],
  [
    'The customer signs for it',
    'Now the money is yours. It shows in Earnings, and we pay it into your bank account.',
  ],
]

export default async function ShopHelp() {
  const [vendor, f] = await Promise.all([getMyVendor(), facts()])
  const money = vendor ? await shopMoney(vendor.id) : null
  const share = `${(money?.rates.commission_bps ?? f?.commission_bps ?? 500) / 100}%`
  const questions: [string, React.ReactNode][] = [
    [
      'What does Creed cost?',
      `Creed keeps ${share} of what you sell, after your discounts. No monthly fee, and no fee for adding items.`,
    ],
    [
      'Who delivers my orders?',
      <>
        Your shop does: your own rider, or you. The customer pays your delivery fee with the order.
        Choose on{' '}
        <Link href="/vendor/riders" className="font-semibold text-brand-700 underline">
          My riders
        </Link>{' '}
        which rider gets it.
      </>,
    ],
    [
      'I cannot take orders today',
      'Switch off “Taking orders” on your home page. Orders that are already in still have to be handled.',
    ],
    [
      'The customer wants to send it back',
      'They tell us in the app and we decide with you. An approved return shows under Returns; confirm it when the item is back.',
    ],
    [
      'How do I sell more?',
      <>
        Good photos, a deal every week and your link on your WhatsApp Status. It is all under{' '}
        <Link href="/vendor/promote" className="font-semibold text-brand-700 underline">
          Promote
        </Link>
        .
      </>,
    ],
    [
      'Can someone help me in the shop?',
      <>
        Yes. Add them under{' '}
        <Link href="/vendor/profile#team" className="font-semibold text-brand-700 underline">
          People who work here
        </Link>
        . They cannot see your bank account.
      </>,
    ],
  ]
  return (
    <>
      <PageHeader title="Help for shops" />
      <Section title="From order to money" id="steps">
        <ol className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {STEPS.map(([title, body], i) => (
            <li key={title} className="rounded-[1.35rem] border border-line bg-card p-5">
              <span className="display grid size-9 place-items-center rounded-full bg-cuke-400 font-extrabold">
                {i + 1}
              </span>
              <h3 className="mt-3 font-bold">{title}</h3>
              <p className="mt-1 text-muted">{body}</p>
            </li>
          ))}
        </ol>
      </Section>
      <Section title="Questions shops ask" id="questions">
        <div className="max-w-3xl divide-y divide-line overflow-hidden rounded-[1.35rem] border border-line bg-card">
          {questions.map(([q, a]) => (
            <details key={q} className="group px-5">
              <summary className="flex min-h-14 cursor-pointer items-center font-bold">{q}</summary>
              <p className="pb-4 text-muted">{a}</p>
            </details>
          ))}
        </div>
      </Section>
      <Card className="max-w-3xl">
        <h2 className="text-lg font-bold">Still stuck?</h2>
        <p className="mb-4 mt-1 text-muted">
          Write to us. For a problem with one order, have its number ready.
        </p>
        <ButtonLink href="/contact" variant="secondary">
          Contact us
        </ButtonLink>
      </Card>
    </>
  )
}

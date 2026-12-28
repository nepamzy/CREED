import Link from '@/components/ui/link'
import { WhatsAppLogo } from '@/components/domain/whatsapp-logo'
import { BuiltByBadge } from '@/components/ui/built-by-badge'
import { Logo } from '@/components/ui/logo'
import { supportEmail, whatsappChannelUrl, whatsappDisplay, whatsappUrl } from '@/lib/contact'

const COLUMNS: { title: string; links: [string, string][] }[] = [
  {
    title: 'Shop',
    links: [
      ['All items', '/products'],
      ['Deals', '/deals'],
      ['Shops', '/vendors'],
      ['My orders', '/orders'],
    ],
  },
  {
    title: 'Help',
    links: [
      ['Questions and answers', '/faq'],
      ['Delivery', '/delivery'],
      ['Payments', '/payments'],
      ['Returns and problems', '/reports'],
      ['Contact us', '/contact'],
    ],
  },
  {
    title: 'Work with Creed',
    links: [
      ['Sell on Creed', '/sell'],
      ['Deliver with Creed', '/ride'],
      ['About Creed', '/about'],
    ],
  },
  {
    title: 'Legal',
    links: [
      ['Terms', '/legal/terms'],
      ['Privacy', '/legal/privacy'],
      ['All documents', '/legal'],
    ],
  },
]

export function StoreFooter() {
  const chat = whatsappUrl()
  const channel = whatsappChannelUrl()
  const email = supportEmail()
  return (
    <footer className="on-dark mt-16 bg-plum-900 pb-20 text-plum-text md:pb-0">
      <div className="mx-auto grid max-w-6xl grid-cols-2 gap-x-6 gap-y-9 px-4 pb-10 pt-12 lg:grid-cols-[1.5fr_repeat(4,1fr)]">
        <div className="col-span-2 lg:col-span-1">
          <Logo tone="light" full height={90} />
          <p className="mt-3 max-w-xs">
            Shops across Kaduna in one place. See the full price first, then sign when it arrives.
          </p>
          <ul className="mt-4 space-y-1">
            {chat && (
              <li>
                <a
                  href={chat}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="touch-target inline-flex items-center gap-2.5 font-semibold text-white hover:underline"
                >
                  <WhatsAppLogo size={26} /> {whatsappDisplay()}
                </a>
              </li>
            )}
            {channel && (
              <li>
                <a
                  href={channel}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="touch-target inline-flex items-center font-semibold text-white hover:underline"
                >
                  Follow Creed on WhatsApp
                </a>
              </li>
            )}
            {email && (
              <li>
                <a
                  href={`mailto:${email}`}
                  className="touch-target inline-flex items-center font-semibold text-white hover:underline"
                >
                  {email}
                </a>
              </li>
            )}
          </ul>
        </div>
        {COLUMNS.map((c) => (
          <nav key={c.title} aria-label={c.title}>
            <h2 className="mb-1.5 font-sans text-base font-bold tracking-normal text-white">
              {c.title}
            </h2>
            <ul>
              {c.links.map(([label, href]) => (
                <li key={href}>
                  <Link
                    href={href}
                    className="inline-flex min-h-10 items-center hover:text-white hover:underline"
                  >
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 border-t border-white/12 px-4 py-5 text-sm">
        <p>© {new Date().getFullYear()} Creed, Kaduna.</p>
        <BuiltByBadge />
      </div>
    </footer>
  )
}

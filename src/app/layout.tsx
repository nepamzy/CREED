import { Analytics } from '@vercel/analytics/next'
import { GoogleTag } from '@/components/analytics/google-tag'
import { Tracker } from '@/components/analytics/tracker'
import type { Metadata, Viewport } from 'next'
import { connection } from 'next/server'
import type { ReactNode } from 'react'
import { preload } from 'react-dom'
import { FirstMoment } from '@/components/first-moment'
import { OfflineBanner } from '@/components/ui/states'
import { RegisterServiceWorker } from '@/components/register-sw'
import { OrderingNotice } from '@/components/domain/ordering-notice'
import { PushRebind } from '@/components/push-rebind'
import { NotificationSound } from '@/components/notification-sound'
import { pushConfig } from '@/server/modules/engagement/push'
import { loadMe } from '@/server/modules/identity-and-access/guard'
import { experienceOf } from '@/server/modules/identity-and-access/policy'
import { ToastProvider } from '@/components/ui/toast'
import { siteUrl } from '@/lib/site'
import './globals.css'

const TITLE = 'Creed: everything Kaduna sells, signed for at your door'
const ABOUT =
  'Shops across Kaduna in one place. See the full price with delivery before you pay, then sign for your order when it arrives.'
const PICTURE = {
  url: '/brand/share.jpg',
  width: 1200,
  height: 630,
  alt: 'Creed, shopping in Kaduna',
}

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: TITLE, template: '%s | Creed' },
  description: ABOUT,
  openGraph: {
    type: 'website',
    siteName: 'Creed',
    title: TITLE,
    description: ABOUT,
    locale: 'en_NG',
    images: [PICTURE],
  },
  twitter: { card: 'summary_large_image', title: TITLE, description: ABOUT, images: [PICTURE.url] },
  manifest: '/manifest.webmanifest',
  applicationName: 'Creed',
}
export const viewport: Viewport = { themeColor: '#ffffff', width: 'device-width', initialScale: 1 }

export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection() // CSP nonces require per-request (dynamic) rendering
  const me = await loadMe()
  // every page is set in these two; named only in the stylesheet they would start one trip later
  for (const letters of ['archivo-latin', 'unbounded-latin'])
    preload(`/fonts/${letters}.woff2`, { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' })
  return (
    <html
      lang="en-NG"
      suppressHydrationWarning // `FirstMoment` writes on it before React wakes up
    >
      <body>
        <FirstMoment />
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-card focus:px-3 focus:py-2"
        >
          Skip to main content
        </a>
        <OrderingNotice />
        <OfflineBanner />
        <NotificationSound
          signedIn={me.who.authenticated}
          newest={me.bell}
          // a new order or a new job is worth asking for more often than a message to a customer
          everySeconds={experienceOf(me.who) === 'customer' ? 60 : 30}
        />
        <PushRebind publicKey={pushConfig()?.publicKey ?? null} viewer={me.viewer} />
        <RegisterServiceWorker />
        <ToastProvider>{children}</ToastProvider>
        <Analytics />
        <GoogleTag />
        <Tracker />
      </body>
    </html>
  )
}

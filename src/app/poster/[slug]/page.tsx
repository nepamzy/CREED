/* eslint-disable @next/next/no-img-element -- a code drawn here, on the server */
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import QRCode from 'qrcode'
import { cn } from '@/components/ui/cn'
import { Wordmark } from '@/components/ui/logo'
import { PrintButton } from '@/components/vendor/print-button'
import { siteUrl } from '@/lib/site'
import { getShop } from '@/server/modules/shop/queries'

export const metadata: Metadata = { title: 'Poster', robots: { index: false } }

/** One sheet of A4 for the wall, the counter or the window: scan it and the shop opens. */
export default async function Poster({ params }: { params: Promise<{ slug: string }> }) {
  const found = await getShop((await params).slug, null)
  if (!found) notFound()
  const { shop } = found
  const url = `${siteUrl()}/vendors/${shop.slug}`
  const code = await QRCode.toDataURL(url, { margin: 1, width: 1000, errorCorrectionLevel: 'Q' })
  return (
    <main id="main" className="min-h-dvh bg-neutral-100 px-4 py-6 print:bg-white print:p-0">
      <div className="mx-auto mb-5 flex max-w-[210mm] flex-wrap items-center justify-between gap-3 print:hidden">
        <p className="max-w-md text-muted">
          Print it on A4 paper, or send this page to a business centre. Put it where people pay.
        </p>
        <PrintButton label="Print the poster" />
      </div>
      <article className="poster mx-auto flex aspect-[210/297] w-full max-w-[210mm] flex-col bg-white text-center text-ink">
        <div className="zig-bottom bg-brand-700 px-[8%] pb-[9%] pt-[8%] text-white">
          <p className="display text-[clamp(1.5rem,6.4vw,3.4rem)] font-extrabold leading-[1.05] print:text-[15mm]">
            Order from us on your phone
          </p>
        </div>
        <div className="flex flex-1 flex-col items-center justify-evenly px-[8%] py-[4%]">
          <h1
            className={cn(
              'line-clamp-4 font-extrabold leading-tight',
              shop.name.length > 40
                ? 'text-[clamp(1.05rem,4vw,2rem)] print:text-[8mm]'
                : 'text-[clamp(1.35rem,5.6vw,2.9rem)] print:text-[12mm]',
            )}
          >
            {shop.name}
          </h1>
          <img
            src={code}
            alt={`Code that opens ${shop.name} on Creed`}
            className="w-[52%] [image-rendering:pixelated]"
          />
          <div className="text-[clamp(0.95rem,2.9vw,1.5rem)] leading-snug print:text-[6.5mm]">
            <p className="font-bold">Point your camera at the code.</p>
            <p>See everything we have, pay safely, and it comes to your door.</p>
          </div>
        </div>
        <footer className="flex items-center justify-between gap-4 border-t-4 border-ink px-[8%] py-[3.5%] text-left">
          <Wordmark full height={72} />
          <p className="text-right font-semibold [overflow-wrap:anywhere] print:text-[5mm]">
            {url.replace(/^https?:\/\//, '')}
          </p>
        </footer>
      </article>
    </main>
  )
}

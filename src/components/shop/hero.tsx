import { ButtonLink } from '@/components/ui/button'
import { SignatureArt } from './signature-art'

const BILL: [string, string][] = [
  ['Atamfa, 6 yards', '₦15,500'],
  ['Zobo, 1 litre', '₦2,000'],
  ['Delivery to Barnawa', '₦900'],
]

/** The first thing people see: what Creed is, and its promise as a signed bill. The bottom edge is torn like a receipt. */
export function Hero() {
  return (
    <section aria-labelledby="hero-h" className="on-dark relative">
      <div aria-hidden="true" className="zig-bottom absolute inset-0 bg-brand-700" />
      <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-5 pb-14 pt-8 text-white md:grid-cols-[1.25fr_1fr] md:px-8 md:pb-0 md:pt-14 lg:gap-16">
        <div className="md:pb-20">
          <h1
            id="hero-h"
            className="max-w-[13ch] text-[2rem] font-extrabold leading-[1.08] sm:text-5xl lg:text-[3.6rem]"
          >
            Everything Kaduna sells, signed for at your door.
          </h1>
          <p className="mt-4 max-w-[38ch] text-[1.05rem] leading-relaxed text-white/90 lg:text-xl">
            Shops across Kaduna in one place. See the full price first, then sign when it arrives.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <ButtonLink href="/products" variant="fresh" size="lg">
              Start shopping
            </ButtonLink>
            <ButtonLink
              href="/sell"
              size="lg"
              className="bg-transparent inset-ring-[1.5px] inset-ring-white/60 hover:bg-white/10"
            >
              Sell on Creed
            </ButtonLink>
          </div>
        </div>
        <div aria-hidden="true" className="hidden self-end justify-self-center md:block">
          <div className="relative -mb-10 w-[21rem] rotate-[3deg] text-ink drop-shadow-[0_24px_40px_rgb(27_8_17/0.35)]">
            <div className="zig-bottom zig-sm rounded-t-2xl bg-white px-7 pb-12 pt-7">
              <p className="display text-lg">Your order</p>
              <ul className="mt-3 divide-y divide-line">
                {BILL.map(([what, price]) => (
                  <li key={what} className="flex justify-between gap-4 py-2.5">
                    <span>{what}</span>
                    <span className="nums font-semibold">{price}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-1 flex items-baseline justify-between border-t-2 border-ink pt-3">
                <span className="font-bold">You pay</span>
                <span className="display text-2xl font-extrabold">₦18,400</span>
              </p>
              <SignatureArt className="mt-5 h-16 w-52 text-brand-700" />
              <p className="border-t border-line-strong pt-1.5 text-sm text-muted">
                Signed at the door
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

/** The three promises, with the signature that makes them real. */
export function Promise() {
  return (
    <section
      aria-labelledby="promise-h"
      className="on-dark overflow-hidden rounded-[1.75rem] bg-plum-900 px-6 py-8 text-white sm:px-10 sm:py-11"
    >
      <h2 id="promise-h" className="sr-only">
        How buying on Creed works
      </h2>
      <div className="grid items-end gap-8 md:grid-cols-[1.4fr_1fr]">
        <ol className="display space-y-2.5 text-[1.3rem] font-bold leading-snug sm:text-[1.9rem]">
          <li>You see the full price before you pay.</li>
          <li>You sign for it when it arrives.</li>
          <li>If it doesn’t come, your money goes back.</li>
        </ol>
        <div className="justify-self-start md:justify-self-end">
          <SignatureArt className="h-20 w-64 text-cuke-400" />
          <p className="mt-1 border-t border-white/30 pt-2 text-sm text-plum-text">
            Nobody else can receive your order.
          </p>
        </div>
      </div>
    </section>
  )
}

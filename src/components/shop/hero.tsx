import { ButtonLink } from '@/components/ui/button'
import { SignatureArt } from './signature-art'
import { SignedBill } from './signed-bill'

/** The first thing people see: what Creed is, and its promise as a signed bill. The bottom edge is torn like a receipt. */
export function Hero() {
  return (
    <section aria-labelledby="hero-h" className="on-dark relative">
      <div aria-hidden="true" className="zig-bottom absolute inset-0 bg-brand-700" />
      <div className="relative mx-auto grid grid-cols-1 max-w-6xl items-center gap-10 px-5 pb-14 pt-8 text-white md:grid-cols-[1.25fr_1fr] md:px-8 md:pb-0 md:pt-14 lg:gap-16">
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
              className="bg-transparent! inset-ring-[1.5px] inset-ring-white/60 hover:bg-white/10!"
            >
              Sell on Creed
            </ButtonLink>
          </div>
        </div>
        <div className="hidden self-end justify-self-center md:block">
          <SignedBill className="-mb-10 rotate-[3deg]" />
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
      <div className="grid grid-cols-1 items-end gap-8 md:grid-cols-[1.4fr_1fr]">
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

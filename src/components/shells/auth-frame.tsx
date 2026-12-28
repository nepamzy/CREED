import type { ReactNode } from 'react'
import { SignedBill } from '@/components/shop/signed-bill'
import { Logo } from '@/components/ui/logo'
import { BackBar } from './back-bar'

/** The frame around signing in and opening an account: the form, and on wide screens the Creed promise beside it. */
export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <aside className="on-dark relative hidden overflow-hidden text-white lg:block">
        <div aria-hidden="true" className="zig-right absolute inset-0 bg-brand-700" />
        <div className="sticky top-0 flex h-dvh max-h-[60rem] flex-col px-12 pb-0 pt-10 xl:px-16">
          <Logo tone="light" full height={90} className="self-start" />
          <p className="display mt-[9vh] max-w-[14ch] text-[2.7rem] font-extrabold leading-[1.08] xl:text-[3.2rem]">
            Everything Kaduna sells, signed for at your door.
          </p>
          <SignedBill className="mt-auto rotate-[-3deg] self-center" />
        </div>
      </aside>
      <main id="main" className="px-5 pb-16 pt-5 sm:px-10 lg:grid lg:content-center lg:py-12">
        <div className="mx-auto w-full max-w-[27rem]">
          <BackBar className="mb-5" />
          <Logo className="mb-9 lg:hidden" />
          {children}
        </div>
      </main>
    </div>
  )
}

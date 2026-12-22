import type { ReactNode } from 'react'
import { StoreShell, Wrap } from '@/components/shells/store-shell'

/** The cart is open to everyone: a visitor's cart lives in a cookie until they sign in. */
export default function CartLayout({ children }: { children: ReactNode }) {
  return (
    <StoreShell>
      <Wrap className="py-5 lg:py-8">{children}</Wrap>
    </StoreShell>
  )
}

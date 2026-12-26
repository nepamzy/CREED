'use client'
import Link from '@/components/ui/link'
import { useEffect, useState } from 'react'
import { Icon } from '@/components/ui/icons'
import { CART_EVENT } from './events'

/** The bag in the header. The number comes from the server, and moves the moment something is added on this page. */
export function CartLink({ count }: { count: number }) {
  const [live, setLive] = useState<{ n: number; from: number } | null>(null)
  useEffect(() => {
    const on = (e: Event) => setLive({ n: (e as CustomEvent<number>).detail, from: count })
    window.addEventListener(CART_EVENT, on)
    return () => window.removeEventListener(CART_EVENT, on)
  }, [count])
  // a new number from the server is newer than what this page heard before
  const n = live && live.from === count ? live.n : count
  return (
    <Link
      href="/cart"
      aria-label={n > 0 ? `Cart, ${n} ${n === 1 ? 'item' : 'items'}` : 'Cart, empty'}
      className="touch-target relative -mr-1.5 grid place-items-center rounded-full hover:bg-surface"
    >
      <Icon name="bag" size={26} />
      {n > 0 && (
        <span
          key={n}
          aria-hidden="true"
          className={`absolute right-0 top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-cuke-400 px-1 text-xs font-extrabold text-ink ${live ? 'cart-bump' : ''}`}
        >
          {n > 99 ? '99+' : n}
        </span>
      )}
    </Link>
  )
}

'use client'
import Link from '@/components/ui/link'
import { useState, useTransition } from 'react'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { useToast } from '@/components/ui/toast'
import { addToCartAction } from '@/server/modules/cart-and-checkout/actions'
import { announceCart } from './events'

const look =
  'absolute bottom-2 right-2 z-10 grid size-11 place-items-center rounded-[0.9rem] bg-brand-700 text-white transition-[background-color,transform] hover:bg-brand-800 active:scale-90'

/** The plus on an item's photo. One tap adds it; an item with sizes or colours opens its page first. */
export function AddButton({
  product,
  name,
  href,
  needsChoice,
  boost,
}: {
  product: string
  name: string
  href: string
  needsChoice: boolean
  boost?: string | null
}) {
  const [busy, start] = useTransition()
  const [added, setAdded] = useState(false)
  const toast = useToast()
  if (needsChoice)
    return (
      <Link href={href} aria-label={`Choose options for ${name}`} className={look}>
        <Icon name="plus" size={22} strokeWidth={2.4} />
      </Link>
    )
  const add = () =>
    start(async () => {
      const r = await addToCartAction({ product, quantity: 1, boost })
      if (!r.ok) return toast(r.error, 'error')
      announceCart(r.count)
      setAdded(true)
      setTimeout(() => setAdded(false), 1600)
      toast('Added to your cart', 'success', { href: '/cart', label: 'View cart' })
    })
  return (
    <button
      type="button"
      onClick={add}
      aria-disabled={busy}
      aria-label={`Add ${name} to cart`}
      className={cn(look, busy && 'opacity-70')}
    >
      <Icon name={added ? 'check' : 'plus'} size={22} strokeWidth={2.4} />
    </button>
  )
}

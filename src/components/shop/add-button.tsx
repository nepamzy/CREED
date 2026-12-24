'use client'
import Link from '@/components/ui/link'
import { useState, useTransition, type ComponentType, type MouseEvent } from 'react'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { useToast } from '@/components/ui/toast'
import { addToCartAction } from '@/server/modules/cart-and-checkout/actions'
import { quickLook } from '@/server/modules/shop/quick-look'
import type { ProductPage } from '@/server/modules/shop/types'
import { announceCart } from './events'

type QuickBuy = ComponentType<{
  p: ProductPage['product']
  href: string
  boost?: string | null
  open: boolean
  onClose: () => void
}>
const look =
  'absolute bottom-2 right-2 z-10 grid size-11 place-items-center rounded-[0.9rem] bg-brand-700 text-white transition-[background-color,transform] hover:bg-brand-800 active:scale-90'

/** The plus on an item's photo. One tap adds it; an item with sizes or colours opens a panel with all of them. */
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
  const [panel, setPanel] = useState<{ p: ProductPage['product']; Buy: QuickBuy } | null>(null)
  const [open, setOpen] = useState(false)
  if (needsChoice) {
    // without scripts, or when the answer does not come, this is a link to the item's page
    const choose = (e: MouseEvent<HTMLAnchorElement>) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return
      e.preventDefault()
      start(async () => {
        try {
          const [p, m] = await Promise.all([quickLook(product), import('./quick-buy')])
          if (!p) throw new Error('nothing to show')
          setPanel({ p, Buy: m.QuickBuy })
          setOpen(true)
        } catch {
          window.location.assign(href)
        }
      })
    }
    return (
      <>
        <Link
          href={href}
          prefetch={false}
          onClick={choose}
          aria-label={`Choose options for ${name}`}
          aria-busy={busy}
          className={cn(look, busy && 'opacity-70')}
        >
          <Icon name="plus" size={22} strokeWidth={2.4} />
        </Link>
        {panel && (
          <panel.Buy
            p={panel.p}
            href={href}
            boost={boost}
            open={open}
            onClose={() => setOpen(false)}
          />
        )}
      </>
    )
  }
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

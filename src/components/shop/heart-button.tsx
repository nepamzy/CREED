'use client'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { useToast } from '@/components/ui/toast'
import { toggleSavedAction } from '@/server/modules/shop/actions'

/** Saves an item for later. A visitor is taken to sign in and brought back. */
export function HeartButton({
  product,
  name,
  saved,
  big,
  className,
}: {
  product: string
  name: string
  saved: boolean
  big?: boolean
  className?: string
}) {
  const [local, setLocal] = useState<boolean | null>(null)
  const [busy, start] = useTransition()
  const toast = useToast()
  const router = useRouter()
  const on = local ?? saved
  const toggle = () => {
    if (busy) return
    setLocal(!on)
    start(async () => {
      const r = await toggleSavedAction(product)
      if (r.ok) {
        setLocal(r.on)
        if (r.on) toast('Saved. We tell you if the price drops.', 'success')
        return
      }
      setLocal(on)
      if (r.signIn)
        router.push(`/login?next=${encodeURIComponent(location.pathname + location.search)}`)
      else toast(r.error ?? 'Could not save this item.', 'error')
    })
  }
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={on}
      aria-label={`Save ${name}`}
      className={cn(
        // the round shape is smaller than the area that can be tapped
        'z-10 grid place-items-center rounded-full bg-white/90 transition-transform after:absolute after:-inset-1.5 after:content-[""] active:scale-90',
        big ? 'size-11' : 'size-[2.4rem]',
        on ? 'text-brand-700' : 'text-ink',
        className,
      )}
    >
      <Icon name="heart" size={big ? 23 : 20} fill={on ? 'currentColor' : 'none'} />
    </button>
  )
}

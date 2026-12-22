'use client'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { useToast } from '@/components/ui/toast'
import { toggleFollowAction } from '@/server/modules/shop/actions'

/** Followers hear when a shop adds items or starts a deal. */
export function FollowButton({
  vendor,
  shop,
  following,
  className,
}: {
  vendor: string
  shop: string
  following: boolean
  className?: string
}) {
  const [local, setLocal] = useState<boolean | null>(null)
  const [busy, start] = useTransition()
  const toast = useToast()
  const router = useRouter()
  const on = local ?? following
  const toggle = () => {
    if (busy) return
    setLocal(!on)
    start(async () => {
      const r = await toggleFollowAction(vendor)
      if (r.ok) {
        setLocal(r.on)
        if (r.on) toast(`You follow ${shop}. We tell you about new items and deals.`, 'success')
        return
      }
      setLocal(on)
      if (r.signIn) router.push(`/login?next=${encodeURIComponent(location.pathname)}`)
      else toast(r.error ?? 'Could not follow this shop.', 'error')
    })
  }
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={on}
      className={cn(
        'touch-target inline-flex shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] px-4 font-bold',
        on
          ? 'bg-cuke-400 hover:bg-cuke-500'
          : 'inset-ring-[1.5px] inset-ring-line-strong/60 hover:bg-surface',
        className,
      )}
    >
      {on && <Icon name="check" size={18} strokeWidth={2.4} />}
      {on ? 'Following' : 'Follow'}
      <span className="sr-only"> {shop}</span>
    </button>
  )
}

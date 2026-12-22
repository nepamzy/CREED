'use client'
import { useRouter } from 'next/navigation'
import { Icon } from '@/components/ui/icons'

/** Back to where the person came from, or to the items when the page was opened from a shared link. */
export function BackButton({ className }: { className?: string }) {
  const router = useRouter()
  return (
    <button
      type="button"
      aria-label="Back"
      onClick={() => (history.length > 1 ? router.back() : router.push('/products'))}
      className={`grid size-11 place-items-center rounded-full bg-white/90 ${className ?? ''}`}
    >
      <Icon name="chevron-left" size={24} strokeWidth={2.2} />
    </button>
  )
}

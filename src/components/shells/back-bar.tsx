'use client'
import { usePathname, useRouter } from 'next/navigation'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'

/** Where a person arrives: nothing to go back to. An item's page has its own arrow on the photo. */
const NONE = [/^\/$/, /^\/(vendor|rider|admin|offline)$/, /^\/products\/[^/]+$/]

/**
 * “Back”, at the top of every page. It returns where the person came from; a page opened on its own (a link somebody sent) goes home.
 */
export function BackBar({ home = '/', className }: { home?: string; className?: string }) {
  const router = useRouter()
  const path = usePathname()
  if (NONE.some((p) => p.test(path))) return null
  return (
    <div className={cn('print:hidden', className)}>
      <button
        type="button"
        onClick={() => {
          // after paying or ordering, the page before is an emptied checkout
          if (path.startsWith('/checkout/placed')) router.push('/orders')
          else if (history.length > 1) router.back()
          else router.push(home)
        }}
        className="inline-flex min-h-11 items-center gap-1 rounded-full border border-line bg-card pl-2.5 pr-4 font-semibold text-ink hover:bg-surface"
      >
        <Icon name="chevron-left" size={20} strokeWidth={2.4} /> Back
      </button>
    </div>
  )
}

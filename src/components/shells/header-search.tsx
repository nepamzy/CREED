'use client'
import { usePathname, useSearchParams } from 'next/navigation'
import { SearchBox } from '@/components/shop/search-box'

/**
 * The header's search. On the results page it keeps showing the words that were searched. It is not put into a `Suspense`: such a
 * part wakes up after the rest of the page, and whoever taps an item in between makes React redraw it with an error.
 */
export function HeaderSearch({ className }: { className?: string }) {
  const path = usePathname()
  const params = useSearchParams()
  const q = path === '/products' ? (params.get('q') ?? '') : ''
  return <SearchBox key={q} value={q} className={className} />
}

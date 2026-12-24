'use client'
import Link from '@/components/ui/link'
import { useEffect, useRef } from 'react'
import { cn } from '@/components/ui/cn'

/** The help pages next to each other. On a phone the row slides, so the page you are on is brought into view. */
export function HelpTabs({
  here,
  pages,
}: {
  here: string
  pages: [href: string, label: string][]
}) {
  const row = useRef<HTMLUListElement>(null)
  useEffect(() => {
    const box = row.current
    const on = box?.querySelector<HTMLElement>('[aria-current]')?.parentElement
    if (box && on) box.scrollLeft = on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2
  }, [here])
  return (
    <nav aria-label="Help" className="-mx-4 mb-7 sm:mb-10">
      <ul ref={row} className="slide-row relative justify-start gap-1.5 px-4">
        {pages.map(([href, label]) => (
          <li key={href}>
            <Link
              href={href}
              aria-current={href === here ? 'page' : undefined}
              className={cn(
                'touch-target inline-flex items-center whitespace-nowrap rounded-full px-4 font-semibold',
                href === here ? 'bg-ink text-white' : 'hover:bg-white/60',
              )}
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

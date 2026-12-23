import type { ReactNode } from 'react'
import { cn } from './cn'

/** A titled block of a page: heading, optional description and actions, then content. */
export function Section({
  title,
  description,
  actions,
  children,
  className,
  id,
}: {
  title: string
  description?: string
  actions?: ReactNode
  children: ReactNode
  className?: string
  /** Its name in an address, so a link can lead here: /vendor/promote#codes. */
  id?: string
}) {
  const hid = id ? `${id}-h` : undefined
  return (
    <section id={id} aria-labelledby={hid} className={cn('mb-8', className)}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id={hid} className="text-xl font-bold sm:text-2xl">
            {title}
          </h2>
          {description && <p className="mt-0.5 max-w-2xl text-muted">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  )
}

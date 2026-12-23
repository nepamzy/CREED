'use client'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { cn } from './cn'
import { Icon } from './icons'

/**
 * A panel over the page: from the bottom on phones, in the middle on larger screens. It is a native <dialog>, so the browser
 * keeps the keyboard inside, closes it with Escape and hides the page behind it from screen readers. What is inside is only made
 * when it opens for the first time, so a page with many of them stays small.
 */
export function Sheet({
  open,
  title,
  onClose,
  children,
  footer,
  className,
}: {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [made, setMade] = useState(open)
  if (open && !made) setMade(true)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-labelledby={id}
      className="m-0 mt-auto w-full max-w-none bg-transparent p-0 text-ink sm:m-auto sm:w-[min(34rem,calc(100vw-3rem))]"
    >
      <div
        className={cn(
          'sheet flex max-h-[88dvh] flex-col rounded-t-[1.75rem] bg-card sm:rounded-[1.75rem]',
          className,
        )}
      >
        <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-4">
          <h2 id={id} className="text-lg font-bold">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="touch-target -mr-2 grid place-items-center rounded-full hover:bg-surface"
          >
            <Icon name="close" size={22} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6">
          {made && children}
        </div>
        {made && footer && <div className="border-t border-line px-5 py-3.5">{footer}</div>}
      </div>
    </dialog>
  )
}

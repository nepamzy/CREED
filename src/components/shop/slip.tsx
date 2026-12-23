import type { ReactNode } from 'react'
import { cn } from '@/components/ui/cn'

/** White receipt paper with a torn end, lying on a coloured band. The examples on the door and help pages are written on it. */
export function Slip({
  title,
  children,
  note,
  className,
}: {
  title: string
  children: ReactNode
  note?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        'relative w-full max-w-[25rem] text-ink drop-shadow-[0_16px_24px_rgb(42_15_28/0.22)]',
        className,
      )}
    >
      <div className="zig-bottom zig-sm rounded-t-2xl bg-white px-6 pb-12 pt-6 sm:px-7">
        <h2 className="text-lg font-bold">{title}</h2>
        {children}
        {note && <p className="mt-4 text-sm text-muted">{note}</p>}
      </div>
    </div>
  )
}

/** The lines of the sum. */
export function SlipLines({ children }: { children: ReactNode }) {
  return <dl className="mt-4 border-t border-line pt-3">{children}</dl>
}

export function SlipLine({ name, children }: { name: ReactNode; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5">
      <dt>{name}</dt>
      <dd className="nums shrink-0 font-semibold">{children}</dd>
    </div>
  )
}

export function SlipTotal({ name, children }: { name: ReactNode; children: ReactNode }) {
  return (
    <div className="mt-1.5 flex items-baseline justify-between gap-4 border-t-2 border-ink pt-3">
      <dt className="font-bold">{name}</dt>
      <dd className="display shrink-0 text-[1.6rem] font-extrabold leading-none">{children}</dd>
    </div>
  )
}

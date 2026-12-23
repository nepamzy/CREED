'use client'
import type { KeyboardEvent } from 'react'
import { cn } from './cn'

const LOOK = {
  light: { bar: 'fill-brand-600', on: 'fill-plum-900', none: 'fill-line' },
  dark: { bar: 'fill-brand-200', on: 'fill-cuke-400', none: 'fill-white/25' },
}

/**
 * Bars for one row of numbers. Pointing at a bar, tapping it, or the arrow keys choose it; the number itself is written by the
 * component around it, so nothing is printed on top of the bars.
 */
export function Bars({
  values,
  chosen,
  onChoose,
  rest,
  label,
  tone = 'light',
  className,
}: {
  values: number[]
  chosen: number
  onChoose: (i: number) => void
  /** The bar that is chosen when nobody points at one. */
  rest: number
  label: string
  tone?: keyof typeof LOOK
  className?: string
}) {
  const max = Math.max(1, ...values)
  const slot = 100 / values.length
  const look = LOOK[tone]
  const keys = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (!step) return
    e.preventDefault()
    onChoose(Math.min(values.length - 1, Math.max(0, chosen + step)))
  }
  return (
    <div
      role="group"
      tabIndex={0}
      aria-label={`${label}. Use the left and right arrow keys to read each day.`}
      onKeyDown={keys}
      onPointerLeave={(e) => e.pointerType === 'mouse' && onChoose(rest)}
      className={cn('rounded-lg', className)}
    >
      <svg aria-hidden="true" className="block h-full w-full">
        {values.map((v, i) => {
          const h = v === 0 ? 2.5 : Math.max(5, (v / max) * 100)
          return (
            <g key={i} onPointerEnter={() => onChoose(i)} onClick={() => onChoose(i)}>
              <rect x={`${i * slot}%`} y="0" width={`${slot}%`} height="100%" fill="transparent" />
              <rect
                x={`${i * slot + slot * 0.09}%`}
                y={`${100 - h}%`}
                width={`${slot * 0.82}%`}
                height={`${h + 12}%`}
                rx="4"
                className={cn(
                  'transition-[fill]',
                  i === chosen ? look.on : v === 0 ? look.none : look.bar,
                )}
              />
            </g>
          )
        })}
      </svg>
    </div>
  )
}

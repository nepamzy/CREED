'use client'
import { pieces } from '@/lib/amount'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'

/** Fewer / how many / more. The number is announced as it changes. */
export function Quantity({
  value,
  max,
  min = 1,
  onChange,
  label,
  busy,
  halves,
  size = 'lg',
}: {
  value: number
  max: number
  min?: number
  onChange: (n: number) => void
  label: string
  busy?: boolean
  /** the number counts half pieces: ½, 1, 1½ */
  halves?: boolean
  size?: 'md' | 'lg'
}) {
  const b = cn(
    'grid place-items-center rounded-[0.8rem] hover:bg-white disabled:opacity-35 disabled:hover:bg-transparent',
    size === 'lg' ? 'h-13 w-12' : 'size-11',
  )
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'inline-flex shrink-0 items-center rounded-[var(--radius-control)] bg-surface',
        busy && 'opacity-60',
      )}
    >
      <button
        type="button"
        onClick={() => onChange(value - 1)}
        disabled={value <= min}
        aria-label={min === 0 && value === 1 ? 'Remove' : halves ? 'Half less' : 'One less'}
        className={b}
      >
        <Icon name={min === 0 && value === 1 ? 'trash' : 'minus'} size={20} strokeWidth={2.2} />
      </button>
      <span aria-live="polite" className="nums min-w-7 text-center text-lg font-bold">
        {pieces(value, halves)}
      </span>
      <button
        type="button"
        onClick={() => onChange(value + 1)}
        disabled={value >= max}
        aria-label={halves ? 'Half more' : 'One more'}
        className={b}
      >
        <Icon name="plus" size={20} strokeWidth={2.2} />
      </button>
    </div>
  )
}

import type { InputHTMLAttributes, ReactNode } from 'react'
import { cn } from './cn'

/** The knob itself. It follows the input that covers the label around it. */
export function SwitchKnob({ on }: { on?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative h-7 w-12 shrink-0 rounded-full transition-colors',
        on === undefined
          ? 'bg-line-strong/70 group-has-checked:bg-leaf-600'
          : on
            ? 'bg-leaf-600'
            : 'bg-line-strong/70',
      )}
    >
      <span
        className={cn(
          'absolute left-0.5 top-0.5 size-6 rounded-full bg-white transition-transform',
          on === undefined ? 'group-has-checked:translate-x-5' : on && 'translate-x-5',
        )}
      />
    </span>
  )
}

/** On or off, for a form. The whole row can be tapped. */
export function Switch({
  label,
  hint,
  className,
  ...props
}: { label: ReactNode; hint?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label
      className={cn(
        'group relative flex min-h-13 cursor-pointer items-center justify-between gap-4 rounded-[1.1rem] py-2 has-focus-visible:outline has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-600',
        className,
      )}
    >
      <span>
        <span className="block font-bold">{label}</span>
        {hint && <span className="block text-sm text-muted">{hint}</span>}
      </span>
      <input
        type="checkbox"
        role="switch"
        className="absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0"
        {...props}
      />
      <SwitchKnob />
    </label>
  )
}

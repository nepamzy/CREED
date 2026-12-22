import type { InputHTMLAttributes, ReactNode } from 'react'
import { cn } from './cn'

const ring =
  'has-focus-visible:outline has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-600'
const cover = 'absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0'

/** A choice as a round chip. Pass `type="checkbox"` or `type="radio"`; the whole chip can be tapped. */
export function Chip({
  children,
  className,
  ...props
}: { children: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label
      className={cn(
        'relative inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full bg-card px-4 font-semibold inset-ring-[1.5px] inset-ring-line-strong/60 transition-colors hover:bg-surface has-checked:bg-brand-700 has-checked:text-white has-checked:inset-ring-brand-700',
        ring,
        className,
      )}
    >
      <input className={cover} {...props} />
      {children}
    </label>
  )
}

/** One of a few choices that need a sentence each. */
export function ChoiceCard({
  title,
  children,
  className,
  ...props
}: { title: string; children: ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, 'title'>) {
  return (
    <label
      className={cn(
        'group relative flex cursor-pointer items-start gap-3 rounded-[1.1rem] bg-card px-4 py-3.5 inset-ring-[1.5px] inset-ring-line-strong/60 transition-colors hover:bg-surface has-checked:bg-brand-50 has-checked:inset-ring-2 has-checked:inset-ring-brand-700',
        ring,
        className,
      )}
    >
      <input type="radio" className={cover} {...props} />
      <span
        aria-hidden="true"
        className="mt-1 grid size-5 shrink-0 place-items-center rounded-full border-2 border-line-strong group-has-checked:border-brand-700"
      >
        <span className="size-2.5 rounded-full group-has-checked:bg-brand-700" />
      </span>
      <span>
        <span className="block font-bold">{title}</span>
        <span className="mt-0.5 block text-sm text-muted">{children}</span>
      </span>
    </label>
  )
}

/** The name, hint and error around a set of choices. */
export function ChoiceGroup({
  legend,
  hint,
  error,
  field,
  children,
}: {
  legend: string
  hint?: string
  error?: string
  /** The name of the answer, so a form can bring the reader here when it is missing. */
  field?: string
  children: ReactNode
}) {
  return (
    <fieldset data-field={field}>
      <legend className="font-semibold">{legend}</legend>
      {hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
      <div className="mt-2.5">{children}</div>
      {error && (
        <p role="alert" className="mt-2 text-sm font-semibold text-danger-700">
          {error}
        </p>
      )}
    </fieldset>
  )
}

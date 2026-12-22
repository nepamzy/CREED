import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { cn } from './cn'

/** How every box that takes text looks. */
export const control =
  'block min-h-13 w-full min-w-0 max-w-full rounded-[var(--radius-control)] border border-line-strong bg-card px-4 py-3 text-base text-ink placeholder:text-muted/80 aria-[invalid=true]:border-danger-700'

type FieldShell = {
  label: ReactNode
  hint?: string
  error?: string
  children: (ids: { id: string; describedBy?: string; invalid: boolean }) => ReactNode
}
export function Field({ label, hint, error, children }: FieldShell) {
  const id = useId()
  const describedBy =
    [hint ? `${id}-hint` : '', error ? `${id}-err` : ''].filter(Boolean).join(' ') || undefined
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block font-semibold">
        {label}
      </label>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-err`} role="alert" className="text-sm font-semibold text-danger-700">
          {error}
        </p>
      )}
    </div>
  )
}

type Common = { label: ReactNode; hint?: string; error?: string }
export function Input({
  label,
  hint,
  error,
  className,
  ...props
}: Common & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Field label={label} hint={hint} error={error}>
      {({ id, describedBy, invalid }) => (
        <input
          id={id}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          className={cn(control, className)}
          {...props}
        />
      )}
    </Field>
  )
}
export function Select({
  label,
  hint,
  error,
  className,
  children,
  ...props
}: Common & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <Field label={label} hint={hint} error={error}>
      {({ id, describedBy, invalid }) => (
        <select
          id={id}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          className={cn(control, className)}
          {...props}
        >
          {children}
        </select>
      )}
    </Field>
  )
}
export function Textarea({
  label,
  hint,
  error,
  className,
  ...props
}: Common & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <Field label={label} hint={hint} error={error}>
      {({ id, describedBy, invalid }) => (
        <textarea
          id={id}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          rows={4}
          className={cn(control, className)}
          {...props}
        />
      )}
    </Field>
  )
}
export function Checkbox({
  label,
  error,
  className,
  ...props
}: { label: ReactNode; error?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId()
  return (
    <div>
      <label className="touch-target flex cursor-pointer items-start gap-3 py-1.5 text-base">
        <input
          type="checkbox"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          className={cn('mt-0.5 size-5 shrink-0 accent-[var(--color-brand-700)]', className)}
          {...props}
        />
        <span>{label}</span>
      </label>
      {error && (
        <p id={`${id}-err`} role="alert" className="text-sm font-semibold text-danger-700">
          {error}
        </p>
      )}
    </div>
  )
}
export function Radio({
  label,
  className,
  ...props
}: { label: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="touch-target flex cursor-pointer items-center gap-3 text-base">
      <input
        type="radio"
        className={cn('size-5 accent-[var(--color-brand-700)]', className)}
        {...props}
      />
      <span>{label}</span>
    </label>
  )
}

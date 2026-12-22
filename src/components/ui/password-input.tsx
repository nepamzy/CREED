'use client'
import { useState, type InputHTMLAttributes } from 'react'
import { cn } from './cn'
import { control, Field } from './fields'

/** One password box with a button to see what was typed, instead of asking for the same password twice. */
export function PasswordInput({
  label = 'Password',
  hint,
  error,
  className,
  ...props
}: { label?: string; hint?: string; error?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const [shown, setShown] = useState(false)
  return (
    <Field label={label} hint={hint} error={error}>
      {({ id, describedBy, invalid }) => (
        <span className="relative block">
          <input
            id={id}
            type={shown ? 'text' : 'password'}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={cn(control, 'pr-20', className)}
            {...props}
          />
          <button
            type="button"
            aria-pressed={shown}
            aria-controls={id}
            onClick={() => setShown((v) => !v)}
            className="absolute inset-y-0 right-0 min-w-16 px-4 font-semibold text-brand-700"
          >
            {shown ? 'Hide' : 'Show'}
          </button>
        </span>
      )}
    </Field>
  )
}

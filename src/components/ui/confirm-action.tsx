'use client'
import { startTransition, useActionState, useEffect, useId, useRef, useState } from 'react'
import { useCodeAgain } from '@/components/forms/code-again'
import { Button } from './button'
import { useToast } from './toast'
import type { ActionState } from '@/server/modules/shared/action-helpers'

/**
 * A button that asks for confirmation before running a server action, optionally collecting a reason.
 * How it went is said at the bottom of the screen, because the button is often gone by then; errors stay inside the dialog.
 */
export function ConfirmAction({
  action,
  fields,
  label,
  title,
  description,
  confirmLabel = 'Confirm',
  danger = false,
  reasonLabel,
  reasonName = 'reason',
  variant,
  size = 'sm',
  className,
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>
  fields?: Record<string, string>
  label: string
  title: string
  description: string
  confirmLabel?: string
  danger?: boolean
  /** When set, a required reason field is shown (and sent as `reasonName`). */
  reasonLabel?: string
  reasonName?: string
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'fresh'
  size?: 'sm' | 'md' | 'lg'
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const toast = useToast()
  const heading = useId()
  const sent = useRef<FormData | null>(null)
  const [state, formAction, pending] = useActionState(async (prev: ActionState, fd: FormData) => {
    sent.current = fd
    const next = await action(prev, fd)
    if (next.ok) {
      setOpen(false)
      if (next.message) toast(next.message, 'success')
    }
    return next
  }, {} as ActionState)
  useCodeAgain(state, () =>
    startTransition(() => {
      if (sent.current) formAction(sent.current)
    }),
  )
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])
  return (
    <>
      <Button
        type="button"
        variant={variant ?? (danger ? 'danger' : 'secondary')}
        size={size}
        className={className}
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
      <dialog
        ref={ref}
        onClose={() => setOpen(false)}
        aria-labelledby={heading}
        className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-[1.5rem] bg-card p-6 text-ink shadow-[var(--shadow-pop)] backdrop:bg-plum-950/60"
      >
        <form action={formAction} className="space-y-4">
          <h2 id={heading} className="text-xl font-bold">
            {title}
          </h2>
          <p className="text-muted">{description}</p>
          {Object.entries(fields ?? {}).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
          {reasonLabel && (
            <label className="block text-sm font-semibold">
              {reasonLabel}
              <textarea
                name={reasonName}
                required
                minLength={5}
                maxLength={300}
                rows={3}
                className="mt-1.5 block w-full rounded-[var(--radius-control)] border border-line-strong bg-card px-4 py-3 text-base font-normal"
              />
            </label>
          )}
          {state.error && (
            <p
              role="alert"
              className="rounded-2xl bg-danger-50 px-4 py-3 font-semibold text-danger-700"
            >
              {state.error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant={danger ? 'danger' : 'primary'} disabled={pending}>
              {pending ? 'Working…' : confirmLabel}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  )
}

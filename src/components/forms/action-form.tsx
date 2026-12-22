'use client'
import { useActionState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import type { ActionState } from '@/server/modules/shared/action-helpers'

/** A form bound to a server action with an accessible success/error message area. */
export function ActionForm({
  action,
  children,
  submitLabel,
  pendingLabel = 'Saving…',
  className,
  hideSubmit,
  variant,
  size,
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>
  children: ReactNode
  submitLabel: string
  pendingLabel?: string
  className?: string
  hideSubmit?: boolean
  /** `fresh` is the green button for saying yes to money or goods. */
  variant?: 'primary' | 'secondary' | 'fresh' | 'danger'
  size?: 'sm' | 'md' | 'lg'
}) {
  const [state, formAction, pending] = useActionState(action, {} as ActionState)
  return (
    <form action={formAction} className={cn('space-y-4', className)}>
      {state.error && (
        <p
          role="alert"
          className="rounded-2xl bg-danger-50 px-4 py-3 font-semibold text-danger-700"
        >
          {state.error}
        </p>
      )}
      {state.message && (
        <p
          role="status"
          className="rounded-2xl bg-success-50 px-4 py-3 font-semibold text-success-700"
        >
          {state.message}
        </p>
      )}
      {children}
      {!hideSubmit && (
        <Button
          type="submit"
          variant={variant}
          size={size}
          disabled={pending}
          className={size === 'lg' ? 'w-full' : undefined}
        >
          {pending ? pendingLabel : submitLabel}
        </Button>
      )}
    </form>
  )
}

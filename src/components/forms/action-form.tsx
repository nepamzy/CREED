'use client'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import type { ActionState } from '@/server/modules/shared/action-helpers'
import { FormNote } from './form-note'
import { useForm } from './use-form'
import { useSaid } from './use-said'

/** A form bound to a server action with an accessible success/error message area. What was typed stays when something is wrong. */
export function ActionForm({
  action,
  children,
  submitLabel,
  pendingLabel = 'Saving…',
  className,
  hideSubmit,
  variant,
  size,
  announce = false,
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
  /** For a form that disappears when it worked: the answer is said at the bottom of the screen instead of inside the form. */
  announce?: boolean
}) {
  const said = useSaid(action)
  const { state, pending, form } = useForm<ActionState>(
    announce ? said : action,
    {},
    { clear: true },
  )
  return (
    <form {...form} className={cn('space-y-4', className)}>
      <FormNote error={state.error} message={announce ? undefined : state.message} />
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

'use client'
import { Button } from '@/components/ui/button'
import type { ActionState } from '@/server/modules/shared/action-helpers'
import { useForm } from './use-form'
import { useSaid } from './use-said'

/** One button that does one thing at once, and says how it went in a short note on the screen. */
export function ActionButton({
  action,
  fields,
  label,
  pendingLabel = 'Saving…',
  variant = 'secondary',
  size = 'md',
  className,
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>
  fields?: Record<string, string>
  label: React.ReactNode
  pendingLabel?: string
  variant?: 'primary' | 'secondary' | 'fresh' | 'danger' | 'ghost'
  size?: 'sm' | 'md' | 'lg'
  className?: string
}) {
  const { pending, form } = useForm<ActionState>(useSaid(action, { errors: true }), {})
  return (
    <form {...form}>
      {Object.entries(fields ?? {}).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Button type="submit" variant={variant} size={size} disabled={pending} className={className}>
        {pending ? pendingLabel : label}
      </Button>
    </form>
  )
}

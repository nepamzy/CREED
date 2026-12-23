'use client'
import { useToast } from '@/components/ui/toast'
import type { ActionState } from '@/server/modules/shared/action-helpers'

type Action = (prev: ActionState, fd: FormData) => Promise<ActionState>

/** Says how it went in the note at the bottom of the screen. It is said there even when the form is gone once the page has changed. */
export function useSaid(action: Action, { errors = false } = {}): Action {
  const toast = useToast()
  return async (prev, fd) => {
    const r = await action(prev, fd)
    if (r.ok && r.message) toast(r.message, 'success')
    if (errors && r.error) toast(r.error, 'error')
    return r
  }
}

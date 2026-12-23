import 'server-only'
import { forbidden, redirect } from 'next/navigation'
import { friendlyDbError, type DbError } from '@/lib/db-errors'
import { kickDispatch } from '@/server/modules/engagement/dispatch'
import { checkAccess } from '@/server/modules/identity-and-access/guard'
import {
  safeNextPath,
  type AccessRequirement,
  type Principal,
} from '@/server/modules/identity-and-access/policy'

/**
 * `field` names the box an error belongs to, so the form can show it there. `again`: the authenticator code is too old; the page asks for a
 * new one and sends the form once more.
 */
export type ActionState = {
  ok?: boolean
  error?: string
  message?: string
  field?: string
  again?: 'code'
}
export const done = (message: string): ActionState => {
  // A successful action may have produced a notification: deliver it within seconds (no-op unless mail/push is configured).
  kickDispatch()
  return { ok: true, message }
}
export const failed = (error: string, field?: string): ActionState => ({
  error,
  ...(field ? { field } : {}),
})
/** `fields` says which box on the form an answer of the database is about, so that box is marked: `{ code_taken: 'code' }`. */
export const dbFailed = (
  e: DbError,
  fallback?: string,
  fields: Record<string, string> = {},
): ActionState => ({
  ...failed(
    friendlyDbError(e, fallback),
    Object.entries(fields).find(([code]) => e?.message?.startsWith(code))?.[1] ??
      // a text that sends people away from Creed: the database says which box it was
      /^contact_in_(\w+)$/.exec(e?.message ?? '')?.[1],
  ),
  ...(e?.message === 'code_again' ? { again: 'code' as const } : {}),
})

/**
 * First gate of every server action: the same central access decision as the page guards.
 * Returns the principal, or an ActionState the action should return to the user. The database re-checks
 * independently (RLS + function checks), so this is defence in depth, not the only control.
 */
export async function gate(
  req: AccessRequirement,
): Promise<{ who: Principal } | { state: ActionState }> {
  const { who, decision } = await checkAccess(req)
  if (decision.allow) return { who }
  return {
    state: failed(
      decision.action === 'forbidden'
        ? 'You are not allowed to do this.'
        : 'Please sign in and confirm your authenticator code to continue.',
    ),
  }
}

export function text(fd: FormData, key: string, max = 500): string {
  const v = fd.get(key)
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}
export function int(fd: FormData, key: string): number | null {
  const v = text(fd, key, 12)
  return /^-?\d{1,9}$/.test(v) ? Number(v) : null
}
export { nairaToKobo } from './money-input'

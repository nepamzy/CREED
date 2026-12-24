import 'server-only'
import { redirect } from 'next/navigation'
import { logger } from '@/lib/logger'
import { sessionIsOver } from '@/server/modules/identity-and-access/session'

/** What the database says on purpose: not valid, not signed in, not allowed, not there. */
const ON_PURPOSE = new Set(['22023', '23505', '23514', '28000', '42501', 'P0001', 'P0002'])

type Reply = { data: unknown; error: { code?: string; message?: string } | null }

/**
 * What a page may make of a reply. "You may not see this" and "there is no such thing" are answers: null. A database that
 * did not answer is not an answer: the page then says that something went wrong, with a button to try again, instead of
 * showing an empty list as if there were nothing. Whoever was signed out on another phone, or locked, in the meantime goes to the door.
 */
export function answer<T>(reply: Reply, what: string): T | null {
  if (!reply.error) return (reply.data as T | null) ?? null
  if (sessionIsOver(reply.error)) redirect('/login')
  const code = reply.error.code ?? ''
  if (ON_PURPOSE.has(code)) return null
  logger.error('the database did not answer', { what, reason: code || reply.error.message })
  throw new Error(`the database did not answer: ${what}`)
}

/** For small things on every page (a number on the bag, on the bell): without an answer the page still works. */
export async function orElse<T>(read: Promise<T>, instead: T): Promise<T> {
  try {
    return await read
  } catch {
    return instead
  }
}

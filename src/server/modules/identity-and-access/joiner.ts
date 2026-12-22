import 'server-only'
import { cookies } from 'next/headers'
import { SESSION_COOKIE_OPTIONS } from '@/lib/supabase/server'
import { safeNextPath } from './policy'
import { sha256Hex } from './security'

/**
 * Remembers, in the browser where an account was opened, which address is waiting to be confirmed and where the person was going.
 * The link in the confirmation e-mail signs someone in only in that browser. Opened anywhere else it just confirms the address, so
 * nobody can be signed in to a stranger's account by tapping a link they were sent.
 */
const COOKIE = 'creed-join'

export async function rememberJoiner(email: string, next: string): Promise<void> {
  ;(await cookies()).set(COOKIE, `${sha256Hex(email)}|${safeNextPath(next)}`, {
    ...SESSION_COOKIE_OPTIONS,
    maxAge: 60 * 60 * 24,
  })
}

/** Where the person was going, when this is the browser the account was opened in. Null anywhere else. */
export async function takeJoiner(email: string): Promise<{ next: string } | null> {
  const store = await cookies()
  const [hash, next] = (store.get(COOKIE)?.value ?? '').split('|')
  if (!hash || hash !== sha256Hex(email)) return null
  store.delete(COOKIE)
  return { next: safeNextPath(next) }
}

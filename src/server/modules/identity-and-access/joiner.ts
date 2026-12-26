import 'server-only'
import { cookies } from 'next/headers'
import { SESSION_COOKIE_OPTIONS } from '@/lib/supabase/shared'
import { safeNextPath } from './policy'

/**
 * Remembers, in the browser where an account was opened, which sign-up that was and where the person was going. The same number waits
 * with the account. Only when the two match does confirming the email keep the password that was typed at sign-up: otherwise a stranger
 * could open an account with somebody's address, wait for them to confirm it, and walk in with a password of their own.
 */
const COOKIE = 'creed-join'
const JOIN = /^[A-Za-z0-9_-]{20,64}$/

export async function rememberJoiner(join: string, next: string): Promise<void> {
  ;(await cookies()).set(COOKIE, `${join}|${safeNextPath(next)}`, {
    ...SESSION_COOKIE_OPTIONS,
    maxAge: 60 * 60 * 24,
  })
}

/** Where the person was going, when this is the browser that sign-up was made in. Null anywhere else. */
export async function sameJoiner(join: string | null): Promise<{ next: string } | null> {
  const [mine, next] = ((await cookies()).get(COOKIE)?.value ?? '').split('|')
  if (!join || !JOIN.test(join) || mine !== join) return null
  return { next: safeNextPath(next) }
}

export const forgetJoiner = async () => {
  ;(await cookies()).delete(COOKIE)
}

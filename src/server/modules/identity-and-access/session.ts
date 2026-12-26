import 'server-only'
import { cache } from 'react'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { Aal } from './policy'

export type Session = {
  userId: string
  email: string | null
  aal: Aal
  /** When the authenticator code was typed, in seconds. Null when this sign-in had none. */
  codeAt: number | null
}

/**
 * The person behind the session cookie. The session is signed by our own sign-in service and the signature is checked right here, so a
 * made-up cookie is nobody, and it costs no question. Whether the session is still open and the account not locked is checked by the
 * database with everything it is asked (`creed_door.check_request`).
 */
export const loadSession = cache(async (): Promise<Session | null> => {
  const { data } = await (await createSupabaseServerClient()).auth.getClaims()
  const c = data?.claims
  if (!c?.sub || c.role !== 'authenticated') return null
  const ways = (Array.isArray(c.amr) ? c.amr : []) as { method?: string; timestamp?: number }[]
  const codes = ways.filter((w) => w.method === 'totp').map((w) => Number(w.timestamp) || 0)
  return {
    userId: c.sub,
    email: c.email || null,
    aal: c.aal === 'aal2' ? 'aal2' : 'aal1',
    codeAt: codes.length > 0 ? Math.max(...codes) : null,
  }
})

/** The answer of the database when a session was closed or its account locked in the meantime. */
export const sessionIsOver = (error: { code?: string } | null) =>
  ['session_gone', 'account_locked', 'PGRST301', 'PGRST303'].includes(error?.code ?? '')

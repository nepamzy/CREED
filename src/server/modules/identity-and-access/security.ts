import 'server-only'
import { createHash } from 'node:crypto'
import { headers } from 'next/headers'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { logger } from '@/lib/logger'

export const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex')

/**
 * The address a visitor comes from. Behind a trusted proxy this is the first X-Forwarded-For hop. Without one the client writes this
 * header itself, so an address never protects an account alone.
 */
async function clientIp(): Promise<string> {
  const h = await headers()
  return (h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'unknown').slice(
    0,
    64,
  )
}

/** Returns true when the action is ALLOWED, and counts it. A refused try does not count. Fails closed if the limiter is unavailable. */
export async function rateLimit(key: string, windowSeconds: number, max: number): Promise<boolean> {
  try {
    const { data, error } = await createSupabaseServiceClient().rpc('rate_limit_hit', {
      p_key: key,
      p_window_seconds: windowSeconds,
      p_max: max,
    })
    if (error) throw error
    return data === true
  } catch (e) {
    logger.error('rate limiter unavailable (failing closed)', { err: String(e) })
    return false
  }
}

const crowdKey = async (what: string) => `${what}:ip:${await clientIp()}`

/**
 * A limit for one internet address. MTN and Airtel put thousands of phones behind one address, so it leaves room for a crowd and only
 * stops machines. What protects one account, one e-mail or one code is its own tight `rateLimit` next to it.
 */
export const crowdLimit = async (what: string, windowSeconds: number, max: number) =>
  rateLimit(await crowdKey(what), windowSeconds, max)

/** Takes one try back, for the address and for one key of its own: signing in with the right password is no try at guessing it. */
export async function undoTry(what: string, key: string) {
  const sb = createSupabaseServiceClient()
  await Promise.all(
    [await crowdKey(what), key].map((p_key) => sb.rpc('rate_limit_undo', { p_key })),
  )
}

/** Append a security event to the audit trail. Never throws. Never include secrets or raw emails. */
export async function recordSecurityEvent(
  actor: string | null,
  action: `auth.${string}` | `mfa.${string}`,
  details: Record<string, unknown> = {},
) {
  try {
    const { error } = await createSupabaseServiceClient().rpc('record_security_event', {
      p_actor: actor,
      p_action: action,
      p_details: details,
    })
    if (error) throw error
  } catch (e) {
    logger.error('failed to record security event', { action, err: String(e) })
  }
}

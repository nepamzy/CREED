import 'server-only'
import { cookies } from 'next/headers'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { SESSION_COOKIE_OPTIONS } from '@/lib/supabase/shared'
import { keyed } from './device'
import { ownerOfLink } from './doors'

/**
 * Somebody opened a link from an email of ours that lets them choose a password: `reset` for a forgotten one, `confirm` for an account that
 * was opened in another browser. The key in the link goes into a cookie that no script can read, so it is neither in the address of the page
 * nor in the history of the browser. It is used up when the new password is saved.
 */
const COOKIE = 'creed-proof'
export type Proof = { kind: 'reset' | 'confirm'; token: string; email: string }
export const linkMark = (token: string) => keyed('reset-link', token)

export async function carryProof(kind: Proof['kind'], token: string): Promise<void> {
  ;(await cookies()).set(COOKIE, `${kind}:${token}`, { ...SESSION_COOKIE_OPTIONS, maxAge: 60 * 30 })
}

/** The proof this browser carries and whose account it opens, or null when there is none or it has run out. */
export async function proofHere(): Promise<Proof | null> {
  const [, kind, token] =
    /^(reset|confirm):([A-Za-z0-9_-]{20,200})$/.exec((await cookies()).get(COOKIE)?.value ?? '') ??
    []
  if (!token) return null
  const email =
    kind === 'confirm'
      ? (await ownerOfLink(token))?.email
      : ((
          await createSupabaseServiceClient().rpc('password_reset_look', {
            p_link: linkMark(token),
          })
        ).data as string | null)
  return email ? { kind: kind as Proof['kind'], token, email } : null
}

export const dropProof = async () => {
  ;(await cookies()).delete(COOKIE)
}

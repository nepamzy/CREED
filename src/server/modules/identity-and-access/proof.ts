import 'server-only'
import { cookies } from 'next/headers'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { SESSION_COOKIE_OPTIONS } from '@/lib/supabase/shared'
import { keyed } from './device'
import { ownerOfCode, ownerOfLink } from './doors'

/**
 * Somebody opened a link from an email of ours that lets them choose a password: `reset` for a forgotten one, `confirm` for an account that
 * was opened in another browser; `code` when they typed the code from that email instead. What proves it goes into a cookie that no script
 * can read, so it is neither in the address of the page nor in the history of the browser. It is used up when the new password is saved.
 */
const COOKIE = 'creed-proof'
export type Proof = { email: string } & (
  { kind: 'reset' | 'confirm'; token: string } | { kind: 'code'; code: string }
)
export const linkMark = (token: string) => keyed('reset-link', token)

const carry = async (value: string) => {
  ;(await cookies()).set(COOKIE, value, { ...SESSION_COOKIE_OPTIONS, maxAge: 60 * 30 })
}
export const carryProof = (kind: 'reset' | 'confirm', token: string) => carry(`${kind}:${token}`)
export const carryCode = (email: string, code: string) =>
  carry(`code:${Buffer.from(`${code} ${email}`).toString('base64url')}`)

/** The proof this browser carries and whose account it opens, or null when there is none or it has run out. */
export async function proofHere(): Promise<Proof | null> {
  const carried = (await cookies()).get(COOKIE)?.value ?? ''
  const typed = /^code:([A-Za-z0-9_-]{12,400})$/.exec(carried)?.[1]
  if (typed) {
    const [code = '', email = ''] = Buffer.from(typed, 'base64url').toString().split(' ')
    return (await ownerOfCode(email, code)) ? { kind: 'code', code, email } : null
  }
  const [, kind, token] = /^(reset|confirm):([A-Za-z0-9_-]{20,200})$/.exec(carried) ?? []
  if (!token) return null
  const email =
    kind === 'confirm'
      ? (await ownerOfLink(token))?.email
      : ((
          await createSupabaseServiceClient().rpc('password_reset_look', {
            p_link: linkMark(token),
          })
        ).data as string | null)
  return email ? { kind: kind as 'reset' | 'confirm', token, email } : null
}

export const dropProof = async () => {
  ;(await cookies()).delete(COOKIE)
}

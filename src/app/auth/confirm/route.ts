import { NextResponse, type NextRequest } from 'next/server'
import { serverEnv } from '@/lib/env'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { takeJoiner } from '@/server/modules/identity-and-access/joiner'
import { settleNewAccount } from '@/server/modules/identity-and-access/new-account'

/**
 * The link in the confirmation e-mail. In the browser where the account was opened it signs the person in and takes them on. Opened
 * anywhere else it only confirms the address, and the person signs in with their password.
 */
export async function GET(request: NextRequest) {
  const base = serverEnv().SITE_URL
  const to = (path: string) => NextResponse.redirect(new URL(path, base))
  const tokenHash = request.nextUrl.searchParams.get('token_hash')
  const type = request.nextUrl.searchParams.get('type')
  if (!tokenHash || (type !== 'email' && type !== 'signup' && type !== 'magiclink'))
    return to('/login?error=1')
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type })
  if (error || !data.user) return to('/login?error=1')
  const joiner = await takeJoiner(data.user.email ?? '')
  const task = await settleNewAccount(data.user)
  if (!joiner) {
    await supabase.auth.signOut({ scope: 'local' })
    return to('/login?confirmed=1')
  }
  const next = task ?? joiner.next
  return to(
    task === '/shop-applied' || task === '/rider'
      ? `/signature-setup?next=${encodeURIComponent(next)}`
      : next,
  )
}

import { NextResponse, type NextRequest } from 'next/server'
import { serverEnv } from '@/lib/env'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { whereFrom } from '@/server/modules/identity-and-access/device'
import { ownerOfLink, rememberDevice } from '@/server/modules/identity-and-access/doors'
import { forgetJoiner, sameJoiner } from '@/server/modules/identity-and-access/joiner'
import { settleNewAccount } from '@/server/modules/identity-and-access/new-account'
import { carryProof } from '@/server/modules/identity-and-access/proof'

/**
 * The link in the confirmation email. In the browser where the account was opened it signs the person in and takes them on. Opened anywhere
 * else it changes nothing yet: the person chooses a password first, because the one the account was opened with may be a stranger's.
 */
export async function GET(request: NextRequest) {
  const base = serverEnv().SITE_URL
  const to = (path: string) => NextResponse.redirect(new URL(path, base))
  const token = request.nextUrl.searchParams.get('token_hash') ?? ''
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(token)) return to('/login?error=1')
  const account = await ownerOfLink(token)
  if (!account) return to('/login?error=1')
  const joiner = await sameJoiner(account.join)
  if (!joiner) {
    await carryProof('confirm', token)
    return to('/reset-password')
  }
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.auth.verifyOtp({ token_hash: token, type: 'signup' })
  if (error || !data.user) return to('/login?error=1')
  await Promise.all([forgetJoiner(), whereFrom().then((h) => rememberDevice(data.user!.id, h))])
  const task = await settleNewAccount(data.user)
  const next = task ?? joiner.next
  return to(
    task === '/shop-applied' || task === '/rider'
      ? `/signature-setup?next=${encodeURIComponent(next)}`
      : next,
  )
}

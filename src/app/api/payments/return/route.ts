import { NextResponse, type NextRequest } from 'next/server'
import { serverEnv } from '@/lib/env'
import { loadSession } from '@/server/modules/identity-and-access/session'
import { cameBack, isReference } from '@/server/modules/payments/came-back'

export const dynamic = 'force-dynamic'

/** Where the customer lands after paying at Paystack. Needs a signed-in session (each call costs a question to Paystack). */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams
  const reference = q.get('reference') ?? q.get('trxref') ?? ''
  const back = (path: string) => NextResponse.redirect(new URL(path, serverEnv().SITE_URL), 303)
  if (!isReference(reference)) return back('/orders')
  const me = await loadSession()
  // paid in another browser than the one they shop in: sign in first, then "My orders" takes them to the right one
  if (!me)
    return back(
      `/login?next=${encodeURIComponent(`/orders?reference=${encodeURIComponent(reference)}`)}`,
    )
  return back(await cameBack(reference, me.userId))
}

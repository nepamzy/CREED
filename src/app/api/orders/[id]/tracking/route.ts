import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { loadSession } from '@/server/modules/identity-and-access/session'
import { wayFor } from '@/server/modules/location/ways'

export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'private, no-store' }

/**
 * Live tracking for ONE order, for the customer who placed it. The database function decides (owner only, second step done, order in
 * transit, rider on shift).
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const id = (await ctx.params).id
  if (!z.uuid().safeParse(id).success)
    return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStore })
  const me = await loadSession()
  if (!me) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: noStore })
  // The page polls every 10 s (6 per minute); allow several tabs but stop a runaway client.
  if (!(await rateLimit(`tracking:${me.userId}`, 60, 40)))
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: noStore })
  const sb = await createSupabaseServerClient()
  // a shop that brings it itself is followed like a rider
  const own = await sb.rpc('order_shop_tracking', { p_order: id })
  const { data, error } = own.data ? own : await sb.rpc('get_order_tracking', { p_order: id })
  if (error) return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStore })
  const t = data as {
    tracking: boolean
    rider?: { lat: number; lng: number }
    destination?: { lat: number | null; lng: number | null }
  }
  const [rider, to] = [t.rider, t.destination]
  const way =
    t.tracking && rider && to?.lat != null && to.lng != null
      ? await wayFor(
          { order: id },
          'to_customer',
          rider,
          { lat: to.lat, lng: to.lng },
          new URL(req.url).searchParams.get('way'),
        )
      : null
  return NextResponse.json({ ...t, way }, { headers: noStore })
}

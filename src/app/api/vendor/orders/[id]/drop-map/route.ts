import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { loadSession } from '@/server/modules/identity-and-access/session'
import type { LatLng } from '@/server/modules/location/geo'
import { wayFor } from '@/server/modules/location/ways'

export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'private, no-store' }

/**
 * For a shop that brings an order itself: the address and the road to it, from where the shop's phone is, or from the shop while the
 * phone has not said. Checked here and again in the database.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const id = (await ctx.params).id
  if (!z.uuid().safeParse(id).success)
    return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStore })
  const me = await loadSession()
  if (!me) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: noStore })
  if (!(await rateLimit(`vendordropmap:${me.userId}`, 60, 40)))
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: noStore })
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('vendor_drop_map', { p_order: id })
  if (error) return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStore })
  const m = data as { active: boolean; shop?: LatLng; destination?: LatLng }
  const asked = new URL(req.url).searchParams
  // sent in a header, so that where somebody is never lands in a list of addresses that were opened
  const at = z
    .tuple([z.coerce.number().min(-90).max(90), z.coerce.number().min(-180).max(180)])
    .safeParse(req.headers.get('x-at')?.split(','))
  const from = at.success ? { lat: at.data[0], lng: at.data[1] } : m.shop
  const way =
    m.active && from && m.destination
      ? await wayFor({ order: id }, 'to_customer', from, m.destination, asked.get('way'))
      : null
  return NextResponse.json({ ...m, way }, { headers: noStore })
}

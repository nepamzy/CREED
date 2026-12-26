import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { loadSession } from '@/server/modules/identity-and-access/session'
import type { LatLng } from '@/server/modules/location/geo'
import { wayFor } from '@/server/modules/location/ways'

export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'private, no-store' }

/** Where the rider is, for the shop that is waiting for ONE rider to collect an order. Checked here and again in the database. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const id = (await ctx.params).id
  if (!z.uuid().safeParse(id).success)
    return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStore })
  const me = await loadSession()
  if (!me) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: noStore })
  if (!(await rateLimit(`vendorridermap:${me.userId}`, 60, 40)))
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: noStore })
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('vendor_rider_map', { p_order: id })
  if (error) return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStore })
  const m = data as { active: boolean; rider?: LatLng | null; shop?: LatLng | null }
  const way =
    m.active && m.rider && m.shop
      ? await wayFor(
          { order: id },
          'to_shop',
          m.rider,
          m.shop,
          new URL(req.url).searchParams.get('way'),
        )
      : null
  return NextResponse.json({ ...m, way }, { headers: noStore })
}

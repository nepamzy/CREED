import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { loadSession } from '@/server/modules/identity-and-access/session'

import { atHeader } from '@/server/modules/location/at-header'
import type { LatLng } from '@/server/modules/location/geo'
import { wayFor } from '@/server/modules/location/ways'

export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'private, no-store' }

/** Where the shop is, for the customer who is coming to collect ONE pickup order. Checked here and again in the database. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const id = (await ctx.params).id
  if (!z.uuid().safeParse(id).success)
    return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStore })
  const me = await loadSession()
  if (!me) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: noStore })
  if (!(await rateLimit(`pickupmap:${me.userId}`, 60, 30)))
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: noStore })
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('customer_pickup_map', { p_order: id })
  if (error) return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStore })
  const m = data as { active: boolean; shop?: LatLng }
  const from = atHeader(req)
  const way =
    m.active && m.shop && from
      ? await wayFor(
          { order: id },
          'to_shop',
          from,
          m.shop,
          new URL(req.url).searchParams.get('way'),
        )
      : null
  return NextResponse.json({ ...m, way }, { headers: noStore })
}

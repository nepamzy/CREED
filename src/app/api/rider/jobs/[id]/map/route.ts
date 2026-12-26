import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { loadSession } from '@/server/modules/identity-and-access/session'
import type { LatLng } from '@/server/modules/location/geo'
import { wayFor } from '@/server/modules/location/ways'

export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'private, no-store' }

/** The rider's own map for ONE active delivery: themselves, the delivery point, and the customer if they chose to share. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const id = (await ctx.params).id
  if (!z.uuid().safeParse(id).success)
    return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStore })
  const me = await loadSession()
  if (!me) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: noStore })
  if (!(await rateLimit(`ridermap:${me.userId}`, 60, 60)))
    return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: noStore })
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('rider_job_map', { p_assignment: id })
  if (error) return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStore })
  const m = data as {
    active: boolean
    stage?: 'to_shop' | 'to_customer'
    rider?: LatLng | null
    shop?: LatLng | null
    destination?: LatLng | null
  }
  const to = m.shop ?? m.destination
  const way =
    m.active && m.stage && m.rider && to
      ? await wayFor(
          { assignment: id },
          m.stage,
          m.rider,
          to,
          new URL(req.url).searchParams.get('way'),
        )
      : null
  return NextResponse.json({ ...m, way }, { headers: noStore })
}

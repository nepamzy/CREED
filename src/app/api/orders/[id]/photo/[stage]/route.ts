import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { loadSession } from '@/server/modules/identity-and-access/session'

export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'private, no-store' }

/** One photo of a parcel. The database decides who may see it: the people of the order and the team. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string; stage: string }> }) {
  const { id, stage } = await ctx.params
  const gone = () => new NextResponse(null, { status: 404, headers: noStore })
  if (!z.uuid().safeParse(id).success || !['packed', 'pickup', 'handover'].includes(stage))
    return gone()
  if (!(await loadSession())) return new NextResponse(null, { status: 401, headers: noStore })
  const sb = await createSupabaseServerClient()
  const { data } = await sb.rpc('delivery_photo', { p_order: id, p_stage: stage })
  if (!data) return gone()
  return new NextResponse(Buffer.from(data as string, 'base64'), {
    headers: { ...noStore, 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff' },
  })
}

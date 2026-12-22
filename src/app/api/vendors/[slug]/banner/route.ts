import { NextResponse, type NextRequest } from 'next/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { clientIp, rateLimit } from '@/server/modules/identity-and-access/security'
import { noPhoto, photoResponse } from '@/server/modules/shop/photo-response'

type Row = { jpeg: string; updated_at: string; vendors: { status: string } }

/** A shop's banner. A shop waiting for approval can already see its own while it sets up. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params
  if (!/^[a-z0-9-]{2,80}$/.test(slug)) return new NextResponse(null, { status: 404 })
  const [allowed, { data }] = await Promise.all([
    rateLimit(`banner:ip:${await clientIp()}`, 60, 600),
    createSupabaseServiceClient()
      .from('vendor_banners')
      .select('jpeg, updated_at, vendors!inner(status, slug)')
      .eq('vendors.slug', slug)
      .maybeSingle(),
  ])
  if (!allowed) return new NextResponse(null, { status: 429 })
  const banner = data as unknown as Row | null
  if (!banner || (banner.vendors.status !== 'approved' && banner.vendors.status !== 'pending'))
    return noPhoto()
  return photoResponse(req, banner.jpeg, banner.updated_at)
}

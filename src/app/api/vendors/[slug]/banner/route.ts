import { NextResponse, type NextRequest } from 'next/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { crowdLimit } from '@/server/modules/identity-and-access/security'
import { readPhotoAsk } from '@/server/modules/shop/photo-address'
import {
  noPhoto,
  notAnAddress,
  photoResponse,
  type StoredPhoto,
} from '@/server/modules/shop/photo-response'

/** A shop's banner. A shop waiting for approval can already see its own while it sets up. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params
  const ask = readPhotoAsk(req.nextUrl.searchParams)
  if (!ask || !/^[a-z0-9-]{2,80}$/.test(slug)) return notAnAddress()
  const [allowed, { data }] = await Promise.all([
    crowdLimit('banner', 60, 5000),
    createSupabaseServiceClient().rpc('shop_banner', { p_slug: slug, p_version: ask.v }),
  ])
  if (!allowed) return new NextResponse(null, { status: 429 })
  return data ? photoResponse(req, ask, data as StoredPhoto) : noPhoto()
}

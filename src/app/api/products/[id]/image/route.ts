import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { clientIp, rateLimit } from '@/server/modules/identity-and-access/security'
import { noPhoto, photoResponse } from '@/server/modules/shop/photo-response'

type Row = {
  jpeg: string
  updated_at: string
  products: { status: string; vendors: { status: string } }
}

/**
 * An item's photo: the main one, or an extra one with `n=1` to `n=4`. Public on purpose, like the catalogue itself. Only photos of
 * active items are served, and only of approved shops and of new shops that are setting up; a hidden item looks the same as one that
 * does not exist.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!z.uuid().safeParse(id).success) return new NextResponse(null, { status: 404 })
  const slot = Number(req.nextUrl.searchParams.get('n') ?? 0)
  const sb = createSupabaseServiceClient()
  const columns = 'jpeg, updated_at, products!inner(status, vendors!inner(status))'
  // the limit is generous (a page of items loads many photos); both are asked together, so a photo costs one round trip
  const [allowed, { data }] = await Promise.all([
    rateLimit(`photo:ip:${await clientIp()}`, 60, 600),
    slot >= 1 && slot <= 4
      ? sb
          .from('product_photos')
          .select(columns)
          .eq('product_id', id)
          .eq('slot', Math.trunc(slot))
          .maybeSingle()
      : sb.from('product_images').select(columns).eq('product_id', id).maybeSingle(),
  ])
  if (!allowed) return new NextResponse(null, { status: 429 })
  const photo = data as unknown as Row | null
  const shop = photo?.products.vendors.status
  if (!photo || photo.products.status !== 'active' || (shop !== 'approved' && shop !== 'pending'))
    return noPhoto()
  return photoResponse(req, photo.jpeg, photo.updated_at)
}

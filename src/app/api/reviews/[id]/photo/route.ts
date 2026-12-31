import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { crowdLimit } from '@/server/modules/identity-and-access/security'
import { readPhotoAsk } from '@/server/modules/shop/photo-address'
import {
  noPhoto,
  notAnAddress,
  photoResponse,
  type StoredPhoto,
} from '@/server/modules/shop/photo-response'

/** The photo a buyer put with a review. Public like the review itself; a hidden review has none. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const ask = readPhotoAsk(req.nextUrl.searchParams)
  if (!ask || !z.uuid().safeParse(id).success) return notAnAddress()
  const [allowed, { data }] = await Promise.all([
    crowdLimit('review-photo', 60, 5_000),
    createSupabaseServiceClient().rpc('review_photo', { p_review: id }),
  ])
  if (!allowed) return new NextResponse(null, { status: 429 })
  const stored = data as StoredPhoto | null
  return stored ? photoResponse(req, ask, stored) : noPhoto()
}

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

/** Four extra photos, and one for each flavour or colour. */
const PLACES = [1, 2, 3, 4, ...Array.from({ length: 30 }, (_, i) => i + 11)].map(String)

/**
 * An item's photo: the main one, or another one with `n`. Public on purpose, like the catalogue itself. Only photos of
 * active items are served, and only of approved shops and of new shops that are setting up; a hidden item looks the same as one that
 * does not exist.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const ask = readPhotoAsk(req.nextUrl.searchParams, PLACES)
  if (!ask || !z.uuid().safeParse(id).success) return notAnAddress()
  // the limit is generous (a page of items loads many photos); both are asked together, so a photo costs one round trip
  const [allowed, { data }] = await Promise.all([
    crowdLimit('photo', 60, 10_000),
    createSupabaseServiceClient().rpc('item_photo', {
      p_product: id,
      p_slot: ask.slot,
      p_version: ask.v,
    }),
  ])
  if (!allowed) return new NextResponse(null, { status: 429 })
  return data ? photoResponse(req, ask, data as StoredPhoto) : noPhoto()
}

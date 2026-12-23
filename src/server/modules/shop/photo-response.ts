import 'server-only'
import { NextResponse, type NextRequest } from 'next/server'
import sharp from 'sharp'
import { logger } from '@/lib/logger'
import type { PhotoAsk } from './photo-address'

const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  // these addresses are left out of the site-wide policy so they can be cached; each answer carries its own
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
}

/** An address that asks for something else than a photo. Nothing is looked up for it. */
export const notAnAddress = () => new NextResponse(null, { status: 404 })

/** A calm empty tile. Pages do not ask for a photo that does not exist; this is for old links and for photos just removed. */
export const noPhoto = () =>
  new NextResponse(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#fef3f7"/></svg>',
    {
      status: 404,
      headers: {
        ...HEADERS,
        'Content-Type': 'image/svg+xml',
        'Cache-Control': 'public, max-age=60, s-maxage=60',
      },
    },
  )

/** `v`: the version the photo has now. `jpeg`: the photo itself, only when the address asked for that version or for none. */
export type StoredPhoto = { v: number; jpeg: string | null }

/**
 * Sends a stored photo in the size and format asked for: WebP on the pages, JPEG (`f=jpg`) for previews in chats and social networks.
 *
 * Its address carries the photo's version, so a changed photo has a new address and the browser can keep the old one for a month. The
 * hosting network asks again every day, so a photo that was taken down does not live on there. Without a version it is kept for ten
 * minutes. An old or a made-up version is sent on to the right address, and nothing is drawn for it.
 */
export async function photoResponse(
  req: NextRequest,
  ask: PhotoAsk,
  stored: StoredPhoto,
): Promise<NextResponse> {
  if (stored.jpeg === null) {
    const q = new URLSearchParams(req.nextUrl.searchParams)
    q.set('v', String(stored.v))
    return new NextResponse(null, {
      status: 307,
      headers: {
        Location: `${req.nextUrl.pathname}?${q}`,
        'Cache-Control': 'public, max-age=60, s-maxage=60',
      },
    })
  }
  const cache = ask.v
    ? 'public, max-age=2592000, s-maxage=86400, stale-while-revalidate=604800, immutable'
    : 'public, max-age=600, s-maxage=600, stale-while-revalidate=86400'
  const etag = `"${stored.v}-${ask.width}${ask.jpg ? 'j' : ''}"`
  if (req.headers.get('if-none-match') === etag)
    return new NextResponse(null, { status: 304, headers: { 'Cache-Control': cache, ETag: etag } })
  try {
    const image = sharp(Buffer.from(stored.jpeg, 'base64'), { limitInputPixels: 50_000_000 })
      .rotate()
      .resize({ width: ask.width, withoutEnlargement: true })
    const body = ask.jpg
      ? await image.jpeg({ quality: 82, mozjpeg: true }).toBuffer()
      : await image.webp({ quality: ask.width <= 400 ? 74 : 80 }).toBuffer()
    return new NextResponse(new Uint8Array(body), {
      headers: {
        ...HEADERS,
        'Content-Type': ask.jpg ? 'image/jpeg' : 'image/webp',
        'Cache-Control': cache,
        ETag: etag,
      },
    })
  } catch (e) {
    logger.error('photo could not be drawn', { reason: e instanceof Error ? e.message : 'unknown' })
    return noPhoto()
  }
}

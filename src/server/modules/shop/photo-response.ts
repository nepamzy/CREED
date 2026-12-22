import 'server-only'
import { NextResponse, type NextRequest } from 'next/server'
import sharp from 'sharp'
import { logger } from '@/lib/logger'

/** Sizes a page may ask for. A fixed list, so nobody can make the server draw endless versions of one photo. */
const WIDTHS = [200, 400, 600, 900, 1400]

/**
 * How long a photo is kept. Its address carries the photo's version (`v`), so a changed photo has a new address and the browser can
 * keep the old one for a month. The hosting network re-checks daily, so a photo that was taken down does not live on there.
 * Without a version it is kept for ten minutes; the shop's own editing screens ask with ?fresh and always get the current one.
 */
const cacheFor = (q: URLSearchParams) =>
  q.has('fresh')
    ? 'private, no-cache'
    : /^\d{9,11}$/.test(q.get('v') ?? '')
      ? 'public, max-age=2592000, s-maxage=86400, stale-while-revalidate=604800, immutable'
      : 'public, max-age=600, s-maxage=600, stale-while-revalidate=86400'

const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  // these addresses are left out of the site-wide policy so they can be cached; each answer carries its own
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
}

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

/** Sends a stored photo in the size and format asked for: WebP on the pages, JPEG (`f=jpg`) for previews in chats and social networks. */
export async function photoResponse(
  req: NextRequest,
  stored: unknown,
  updatedAt: string,
): Promise<NextResponse> {
  const q = req.nextUrl.searchParams
  const width = WIDTHS.find((w) => String(w) === q.get('w')) ?? 900
  const jpg = q.get('f') === 'jpg'
  const cache = cacheFor(q)
  const etag = `"${new Date(updatedAt).getTime()}-${width}${jpg ? 'j' : ''}"`
  if (req.headers.get('if-none-match') === etag)
    return new NextResponse(null, { status: 304, headers: { 'Cache-Control': cache, ETag: etag } })
  try {
    const image = sharp(Buffer.from(String(stored).replace(/^\\x/, ''), 'hex'), {
      limitInputPixels: 50_000_000,
    })
      .rotate()
      .resize({ width, withoutEnlargement: true })
    const body = jpg
      ? await image.jpeg({ quality: 82, mozjpeg: true }).toBuffer()
      : await image.webp({ quality: width <= 400 ? 74 : 80 }).toBuffer()
    return new NextResponse(new Uint8Array(body), {
      headers: {
        ...HEADERS,
        'Content-Type': jpg ? 'image/jpeg' : 'image/webp',
        'Cache-Control': cache,
        ETag: etag,
      },
    })
  } catch (e) {
    logger.error('photo could not be drawn', { reason: e instanceof Error ? e.message : 'unknown' })
    return noPhoto()
  }
}

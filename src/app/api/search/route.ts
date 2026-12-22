import { NextResponse, type NextRequest } from 'next/server'
import { allowSearch, suggest } from '@/server/modules/shop/queries'

const NOTHING = { products: [], shops: [], categories: [] }

/** Suggestions while someone types in the search box. The same for everybody, so the network may keep an answer for a minute. */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 60)
  if (q.length < 2) return NextResponse.json(NOTHING)
  if (!(await allowSearch())) return NextResponse.json(NOTHING, { status: 429 })
  try {
    return NextResponse.json(await suggest(q), {
      headers: { 'Cache-Control': 'public, max-age=60, s-maxage=120' },
    })
  } catch {
    return NextResponse.json(NOTHING)
  }
}

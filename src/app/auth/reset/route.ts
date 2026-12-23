import { NextResponse, type NextRequest } from 'next/server'
import { serverEnv } from '@/lib/env'
import { carryProof } from '@/server/modules/identity-and-access/proof'

/** The link in the email for a forgotten password. It changes nothing: it only leads to the page where the new one is chosen. */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('key') ?? ''
  if (/^[A-Za-z0-9_-]{43}$/.test(token)) await carryProof('reset', token)
  return NextResponse.redirect(new URL('/reset-password', serverEnv().SITE_URL))
}

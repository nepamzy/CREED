import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { looksLikeBurglar } from '@/lib/burglars'
import { googleTagId } from '@/lib/google-tag'
import { doorHeaders, SESSION_COOKIE, SESSION_COOKIE_OPTIONS } from '@/lib/supabase/shared'

/**
 * The proxy does three things only:
 *  1. refreshes the Supabase session cookies on every page request,
 *  2. sets a per-request nonce-based Content-Security-Policy, and
 *  3. sends programs that try the doors of other people's software away without waking anything up.
 * It is NOT the authorization layer: authorization is enforced in server layouts/actions
 * (requireAuth / enforceRoutePolicy) and in the database (RLS, aal2 policies).
 */
export async function proxy(request: NextRequest) {
  if (looksLikeBurglar(request.nextUrl.pathname)) return new NextResponse(null, { status: 404 })
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64')
  const isDev = process.env.NODE_ENV === 'development'
  // The Google tag needs its own script, image-beacon and report hosts, and only when a tag id is configured.
  const g = googleTagId()
  const gConnect = g
    ? ' https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com'
    : ''
  const gImg = g ? ' https://www.google-analytics.com https://www.googletagmanager.com' : ''
  const csp = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' ${isDev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    `img-src 'self' blob: data: https://server.arcgisonline.com https://ibasemaps-api.arcgis.com https://tile.openstreetmap.org${gImg}`,
    `font-src 'self'`,
    `connect-src 'self'${gConnect}`,
    `worker-src 'self'`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
    ...(isDev ? [] : ['upgrade-insecure-requests']),
  ].join('; ')

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('x-request-id', crypto.randomUUID())
  requestHeaders.set('x-pathname', request.nextUrl.pathname + request.nextUrl.search)
  requestHeaders.set('Content-Security-Policy', csp)

  let response = NextResponse.next({ request: { headers: requestHeaders } })

  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_PUBLISHABLE_KEY
  if (url && key) {
    const supabase = createServerClient(url, key, {
      cookieOptions: { name: SESSION_COOKIE },
      global: { headers: doorHeaders() },
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list) => {
          for (const { name, value } of list) request.cookies.set(name, value)
          response = NextResponse.next({ request: { headers: requestHeaders } })
          for (const { name, value, options } of list) {
            response.cookies.set(name, value, { ...options, ...SESSION_COOKIE_OPTIONS })
          }
        },
      },
    })
    // Checks the signature of the session here, without a question to anybody, and renews the session when its hour is over.
    await supabase.auth.getClaims()
  }

  response.headers.set('Content-Security-Policy', csp)
  return response
}

export const config = {
  matcher: [
    {
      source:
        '/((?!_next/static|_next/image|favicon.ico|icons/|fonts/|manifest.webmanifest|robots.txt|sitemap.xml|sitemap/|sw.js|api/search|api/products/[^/]+/image|api/vendors/[^/]+/banner|.*\\.(?:svg|png|jpg|jpeg|gif|webp|mp4)$).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
}

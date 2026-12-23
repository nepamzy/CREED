import type { NextConfig } from 'next'

const commonHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
]
// Location is allowed for this site's own pages (never for embedded third parties). Nothing asks for it except the screens that
// say so: the rider's shift, the customer while their order is on its way, and the shop's phone while it has open orders. The
// browser still asks each person once.
const POLICY = {
  key: 'Permissions-Policy',
  value: 'camera=(self), microphone=(), geolocation=(self), payment=()',
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // only used by `next dev`: the local site is opened as 127.0.0.1, like in .env.local and the browser tests
  allowedDevOrigins: ['127.0.0.1'],
  devIndicators: false,
  reactStrictMode: true,
  // photos have a door of their own that makes the sizes; this one would let anybody have our server draw pictures all day
  images: { unoptimized: true },
  // `authInterrupts` is for `forbidden()`, the page for "you may not see this"; Next 16 still calls it experimental.
  // An item is saved with up to five photos in one form, which is more than the 1 MB default
  experimental: { authInterrupts: true, serverActions: { bodySizeLimit: '4mb' } },
  async redirects() {
    return [
      { source: '/refunds', destination: '/reports', permanent: true },
      { source: '/shops', destination: '/vendors', permanent: true },
      { source: '/shop/:slug', destination: '/vendors/:slug', permanent: true },
      { source: '/rider/jobs', destination: '/rider', permanent: false },
      { source: '/admin/emergency', destination: '/admin', permanent: false },
      { source: '/admin/reports', destination: '/admin/growth', permanent: false },
    ]
  },
  async headers() {
    return [
      { source: '/:path*', headers: commonHeaders },
      // site pictures, the logo and ready-made item photos never change under the same name: keep them in the browser and on the network.
      // Only files IN these folders ("+"): /categories itself is a page, and a page belongs to the person who asked for it.
      {
        source: '/:folder(catalogue|categories|brand|icons|fonts)/:file+',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, s-maxage=31536000, stale-while-revalidate=604800',
          },
        ],
      },
      { source: '/:path*', headers: [POLICY] },
    ]
  },
}

export default nextConfig

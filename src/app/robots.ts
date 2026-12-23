import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/site'

/** Search engines may read the shop front. Work places, accounts and orders are nobody's business but their owner's. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      // the photos of the items and the banners of the shops come from there
      allow: ['/', '/api/products/', '/api/vendors/'],
      disallow: [
        '/account',
        '/admin',
        '/api/',
        '/apply',
        '/auth/',
        '/cart',
        '/cases',
        '/checkout',
        '/confirm/',
        '/join/',
        '/mfa',
        '/notifications',
        '/orders',
        '/poster',
        '/rider$',
        '/rider/',
        '/rider-apply',
        '/signature-setup',
        '/staff-login',
        '/vendor$',
        '/vendor/',
      ],
    },
    sitemap: `${siteUrl()}/sitemap.xml`,
  }
}

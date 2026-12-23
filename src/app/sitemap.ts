import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/site'
import { LEGAL_PUBLIC } from '@/content/legal-public.generated'
import { listCategories, sitemapEntries } from '@/server/modules/shop/queries'

/** Built when it is asked for, from what is on sale at that moment (the list itself is kept for an hour). */
export const dynamic = 'force-dynamic'

const PAGES = [
  '/products',
  '/deals',
  '/vendors',
  '/categories',
  '/sell',
  '/ride',
  '/about',
  '/faq',
  '/delivery',
  '/payments',
  '/reports',
  '/contact',
  '/legal',
]

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const site = siteUrl()
  const [categories, entries] = await Promise.all([listCategories(), sitemapEntries()])
  return [
    { url: `${site}/`, changeFrequency: 'daily', priority: 1 },
    ...PAGES.map((p) => ({ url: `${site}${p}` })),
    ...LEGAL_PUBLIC.filter((d) => !d.draft).map((d) => ({ url: `${site}/legal/${d.slug}` })),
    ...categories.map((c) => ({ url: `${site}/products?category=${c.slug}` })),
    ...entries.shops.map((s) => ({ url: `${site}/vendors/${s.slug}`, lastModified: s.at })),
    ...entries.products.map((p) => ({ url: `${site}/products/${p.id}`, lastModified: p.at })),
  ]
}

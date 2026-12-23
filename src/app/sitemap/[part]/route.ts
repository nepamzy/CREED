import { LEGAL_PUBLIC } from '@/content/legal-public.generated'
import { pageList, partOf, xml } from '@/lib/sitemap'
import { siteUrl } from '@/lib/site'
import { listCategories, sitemapPart } from '@/server/modules/shop/queries'

export const dynamic = 'force-dynamic'

const PAGES = [
  '/',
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

/** Part 0: every page that is always there and every shop. Part 1 and up: the items, ten thousand in each. */
export async function GET(_: Request, { params }: { params: Promise<{ part: string }> }) {
  const part = partOf((await params).part)
  if (part === null) return new Response('Not found', { status: 404 })
  const site = siteUrl()
  const [list, categories] = await Promise.all([
    sitemapPart(part),
    part === 0 ? listCategories() : [],
  ])
  if (part > 0) {
    if (list.products.length === 0) return new Response('Not found', { status: 404 })
    return xml(pageList(list.products.map((p) => ({ url: `${site}/products/${p.id}`, at: p.at }))))
  }
  return xml(
    pageList([
      ...PAGES.map((p) => ({ url: `${site}${p}` })),
      ...LEGAL_PUBLIC.filter((d) => !d.draft).map((d) => ({ url: `${site}/legal/${d.slug}` })),
      ...categories.map((c) => ({ url: `${site}/products?category=${c.slug}` })),
      ...list.shops.map((s) => ({ url: `${site}/vendors/${s.slug}`, at: s.at })),
    ]),
  )
}

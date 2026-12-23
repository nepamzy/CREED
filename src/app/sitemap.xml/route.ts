import { listOfLists, xml } from '@/lib/sitemap'
import { siteUrl } from '@/lib/site'
import { sitemapPart } from '@/server/modules/shop/queries'

export const dynamic = 'force-dynamic'

/** Where the lists are. One list with a whole town in it is several megabytes, and that is too much for one answer. */
export async function GET() {
  const { parts } = await sitemapPart(0)
  return xml(
    listOfLists(Array.from({ length: parts + 1 }, (_, n) => `${siteUrl()}/sitemap/${n}.xml`)),
  )
}

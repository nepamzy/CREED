/** The two kinds of lists search engines read: one with pages, and one that says where the lists are. */

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n'
const SCHEMA = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'
const escape = (v: string) =>
  v.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!,
  )

/** `at` is when the page last changed. */
export type Entry = { url: string; at?: string }
const line = (tag: string, { url, at }: Entry) =>
  `<${tag}><loc>${escape(url)}</loc>${at ? `<lastmod>${escape(at)}</lastmod>` : ''}</${tag}>\n`

export const pageList = (entries: Entry[]) =>
  `${HEAD}<urlset ${SCHEMA}>\n${entries.map((e) => line('url', e)).join('')}</urlset>\n`
export const listOfLists = (urls: string[]) =>
  `${HEAD}<sitemapindex ${SCHEMA}>\n${urls.map((url) => line('sitemap', { url })).join('')}</sitemapindex>\n`

/** "3.xml" is part 3. Null for anything that is not a part. */
export const partOf = (file: string) => {
  const m = /^(0|[1-9]\d{0,2})\.xml$/.exec(file)
  return m ? Number(m[1]) : null
}

export const xml = (body: string) =>
  new Response(body, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400',
    },
  })

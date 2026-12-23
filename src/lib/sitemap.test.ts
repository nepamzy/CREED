import { describe, expect, it } from 'vitest'
import { listOfLists, pageList, partOf } from './sitemap'

describe('the lists for search engines', () => {
  it('are proper XML, also with an "&" in an address', () => {
    const out = pageList([
      { url: 'https://creed.test/products?category=food&sort=newest' },
      { url: 'https://creed.test/vendors/a', at: '2026-12-01T10:00:00+00:00' },
    ])
    expect(out).toContain('<loc>https://creed.test/products?category=food&amp;sort=newest</loc>')
    expect(out).toContain('<lastmod>2026-12-01T10:00:00+00:00</lastmod>')
    expect(out.match(/<url>/g)).toHaveLength(2)
    expect(listOfLists(['https://creed.test/sitemap/0.xml'])).toContain(
      '<sitemap><loc>https://creed.test/sitemap/0.xml</loc></sitemap>',
    )
  })
  it('knows a part from anything else', () => {
    expect(['0.xml', '12.xml', '999.xml'].map(partOf)).toEqual([0, 12, 999])
    for (const no of ['1', '01.xml', '-1.xml', '1000.xml', 'a.xml', '1.xml.gz', ''])
      expect(partOf(no), no).toBeNull()
  })
})

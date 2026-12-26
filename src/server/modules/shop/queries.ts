import 'server-only'
import { NO_PACKS, type Packs } from '@/lib/packs'
import { after } from 'next/server'
import { cache } from 'react'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { createSupabasePublicClient } from '@/lib/supabase/public'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { kept } from '@/server/kept'
import { loadMe } from '@/server/modules/identity-and-access/guard'
import { crowdLimit } from '@/server/modules/identity-and-access/security'
import { type Filters, parseFilters } from './filters'
import type {
  Area,
  Category,
  Facts,
  HomeFeed,
  ProductCard,
  ProductPage,
  PublicReviews,
  ShopCard,
  ShopPage,
  Suggestions,
} from './types'

export const PAGE_SIZE = 24
/** The lists of the whole town: front page, all items, all shops, categories, suggestions. */
export const CATALOGUE_TAG = 'catalogue'
/** Every page of one shop or one item. A shop's own pages also carry its name, so a change empties only what it touches. */
export const PAGES_TAG = 'pages'
export const shopTag = (slug: string) => `shop:${slug}`
export const itemTag = (id: string) => `item:${id}`
/** Settings the owner can change; the settings page clears it. */
export const FACTS_TAG = 'facts'

async function publicRpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await createSupabasePublicClient().rpc(fn, args)
  if (error) throw new Error(`${fn} ${error.code ?? ''}`)
  return data as T
}
/** Runs a catalogue read; a failure is written to the log and shown to the page as "nothing came back". */
async function safe<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run()
  } catch (e) {
    logger.error('catalogue read failed', { fn: e instanceof Error ? e.message : 'unknown' })
    return null
  }
}

const cachedAreas = kept('areas', { fresh: 300, longest: 3600, tags: () => ['areas'] }, () =>
  publicRpc<Area[]>('list_areas', {}),
)
const cachedCategories = kept(
  'categories',
  { fresh: 300, longest: 3600, tags: () => [CATALOGUE_TAG] },
  () => publicRpc<Category[]>('list_categories', {}),
)
const cachedFacts = kept('facts', { fresh: 60, longest: 600, tags: () => [FACTS_TAG] }, () =>
  publicRpc<Facts>('creed_facts', {}),
)
const cachedHome = kept(
  'home',
  { fresh: 60, longest: 300, tags: () => [CATALOGUE_TAG] },
  (area: string | null) => publicRpc<HomeFeed>('home_feed', { p_area: area }),
)
type Page<T> = { items: T[]; more: boolean; close?: boolean }
const cachedBrowse = kept(
  'browse',
  {
    fresh: 60,
    longest: 300,
    tags: ([args]) => (args.p_shop ? [PAGES_TAG, shopTag(String(args.p_shop))] : [CATALOGUE_TAG]),
  },
  (args: Record<string, unknown>) => publicRpc<Page<ProductCard>>('browse_products', args),
)
const cachedShops = kept(
  'shops',
  { fresh: 60, longest: 300, tags: () => [CATALOGUE_TAG] },
  (args: Record<string, unknown>) => publicRpc<Page<ShopCard>>('browse_vendors', args),
)
const paysFirst = (vendor: string) => publicRpc<number | null>('pays_first', { p_vendor: vendor })
const cachedProduct = kept(
  'product',
  { fresh: 60, longest: 120, tags: ([id]) => [PAGES_TAG, itemTag(id)] },
  async (id: string, area: string | null) => {
    const [page, packs] = await Promise.all([
      publicRpc<Omit<ProductPage, 'similar' | 'packs' | 'payFirst'> | null>('get_product', {
        p_product: id,
        p_area: area,
      }),
      publicRpc<Packs | null>('product_packs', { p_product: id }),
    ])
    return page && { ...page, packs: packs ?? NO_PACKS, payFirst: await paysFirst(page.shop.id) }
  },
)
const cachedShop = kept(
  'shop',
  { fresh: 60, longest: 120, tags: ([slug]) => [PAGES_TAG, shopTag(slug)] },
  async (slug: string, area: string | null) => {
    const page = await publicRpc<Omit<ShopPage, 'payFirst'> | null>('get_shop', {
      p_slug: slug,
      p_area: area,
    })
    return page && { ...page, payFirst: await paysFirst(page.shop.id) }
  },
)
const REVIEWS = 10
const cachedReviews = kept(
  'reviews',
  { fresh: 60, longest: 300, tags: ([slug]) => [PAGES_TAG, shopTag(slug)] },
  (slug: string, page: number) =>
    publicRpc<PublicReviews | null>('get_vendor_reviews', {
      p_slug: slug,
      p_limit: REVIEWS,
      p_offset: (page - 1) * REVIEWS,
    }),
)

type SitemapPart = {
  parts: number
  shops: { slug: string; at: string }[]
  products: { id: string; at: string }[]
}
const cachedSitemap = kept(
  'sitemap',
  { fresh: 3600, longest: 86400, tags: () => ['sitemap'] },
  (part: number) => publicRpc<Partial<SitemapPart>>('sitemap_entries', { p_part: part }),
)
/** For search engines. Part 0 has the shops and says how many parts of items there are; part 1 and up have the items. */
export const sitemapPart = async (part: number): Promise<SitemapPart> => ({
  parts: 0,
  shops: [],
  products: [],
  ...(await safe(() => cachedSitemap(part))),
})

export const listAreas = cache(async () => (await safe(cachedAreas)) ?? [])
/** Null when it could not be read: a page then leaves the number out instead of guessing. */
export const facts = cache(async () => safe(cachedFacts))
export const listCategories = cache(async () => (await safe(cachedCategories)) ?? [])
/** The friend behind an invitation code, and what the new person gets for it. Null when the code is unknown or invitations are off. */
export const friendOf = (code: string) =>
  safe(() =>
    publicRpc<{ from: string | null; give_kobo: number; min_order_kobo: number } | null>(
      'referral_check',
      { p_code: code },
    ),
  )
export const homeFeed = (area: string | null) => safe(() => cachedHome(area))

export const browse = (
  f: Filters,
  area: string | null,
  opts: { shop?: string; size?: number } = {},
) => {
  const size = opts.size ?? PAGE_SIZE
  return safe(() =>
    cachedBrowse({
      p_q: f.q || null,
      p_category: f.category ?? null,
      p_area: area,
      p_deals: f.deals === '1',
      p_open_only: f.open === '1',
      p_min: f.min ?? null,
      p_max: f.max ?? null,
      p_condition: f.condition ?? null,
      p_shop: opts.shop ?? null,
      p_sort: f.sort,
      p_limit: size,
      p_offset: (f.page - 1) * size,
    }),
  )
}
export const browseShops = (f: Filters, area: string | null, size = PAGE_SIZE) =>
  safe(() =>
    cachedShops({
      p_q: f.q || null,
      p_category: f.category ?? null,
      p_area: area,
      p_open_only: f.open === '1',
      p_sort: f.sort === 'nearest' ? 'nearest' : 'recommended',
      p_limit: size,
      p_offset: (f.page - 1) * size,
    }),
  )

/** One item with everything its page shows. Read once per request, also for the page's title and preview picture. */
export const getProduct = cache(
  async (id: string, area: string | null): Promise<ProductPage | null> => {
    if (!z.uuid().safeParse(id).success) return null
    const page = await safe(() => cachedProduct(id, area))
    if (!page) return null
    // what is similar: the first of its category, a list that everybody who looks around in that category shares
    const like = await browse(parseFilters({ category: page.product.category ?? undefined }), area)
    return {
      ...page,
      similar: (like?.items ?? []).filter((x) => x.shop_slug !== page.shop.slug).slice(0, 8),
    }
  },
)
export const getShop = cache(async (slug: string, area: string | null) =>
  /^[a-z0-9-]{2,80}$/.test(slug) ? safe(() => cachedShop(slug, area)) : null,
)
export const shopReviews = (slug: string, page = 1) => safe(() => cachedReviews(slug, page))
export const productCards = (ids: string[], area: string | null) =>
  safe(() => publicRpc<ProductCard[]>('product_cards', { p_ids: ids.slice(0, 24), p_area: area }))

export const suggest = kept(
  'suggest',
  { fresh: 120, longest: 600, tags: () => [CATALOGUE_TAG] },
  (q: string) => publicRpc<Suggestions>('search_suggest', { p_q: q }),
)

/** Stops a machine that searches without end. Returns false when the limit is reached. */
export const allowSearch = async () => crowdLimit('search', 60, 1500)

/** Remembers what was searched and how much was found, so the owner can see what people want and cannot buy yet. */
export function noteSearch(q: string, found: number) {
  after(async () => {
    await createSupabaseServiceClient().rpc('search_note', {
      p_q: q,
      p_found: found,
    })
  })
}
/** Counts a tap on a paid place. */
export function noteBoostTap(boost: string) {
  if (!z.uuid().safeParse(boost).success) return
  after(async () => {
    await createSupabaseServiceClient().rpc('boost_tap', { p_boost: boost })
  })
}

async function mine<T>(fn: string, args?: Record<string, unknown>): Promise<T | null> {
  const { who } = await loadMe()
  if (!who.authenticated || !who.roles.includes('customer')) return null
  const { data, error } = await (await createSupabaseServerClient()).rpc(fn, args)
  return error ? null : (data as T)
}
/** The items this person saved, so their hearts show filled. Empty for visitors. */
export const savedIds = async () => new Set((await loadMe()).saved)
export const buyAgain = async (area: string | null, limit = 8) =>
  (await mine<ProductCard[]>('buy_again', { p_area: area, p_limit: limit })) ?? []
export const savedItems = async (area: string | null) =>
  (await mine<(ProductCard & { saved_price_kobo?: number | null })[]>('wishlist_list', {
    p_area: area,
  })) ?? []
export const followedShops = async (area: string | null) =>
  (await mine<ShopCard[]>('my_followed_shops', { p_area: area })) ?? []
export const follows = async (shop: string) => (await loadMe()).follows.includes(shop)

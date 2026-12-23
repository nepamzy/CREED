import 'server-only'
import { unstable_cache } from 'next/cache'
import { after } from 'next/server'
import { cache } from 'react'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { createSupabasePublicClient } from '@/lib/supabase/public'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { clientIp, rateLimit } from '@/server/modules/identity-and-access/security'
import type { Filters } from './filters'
import type {
  Area,
  Category,
  Facts,
  HomeFeed,
  ProductCard,
  ProductPage,
  ShopCard,
  ShopPage,
  Suggestions,
} from './types'

export const PAGE_SIZE = 24
/** Everything cached here carries this tag. Shop actions clear it, so a shop sees its own change at once. */
export const CATALOGUE_TAG = 'catalogue'
/** Settings the owner can change; the settings page clears it. */
export const FACTS_TAG = 'facts'
const seconds = (n: number) => (process.env.APP_ENV === 'local' ? 1 : n)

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

const cachedAreas = unstable_cache(() => publicRpc<Area[]>('list_areas', {}), ['areas'], {
  tags: ['areas'],
  revalidate: seconds(300),
})
const cachedCategories = unstable_cache(
  () => publicRpc<Category[]>('list_categories', {}),
  ['categories'],
  { tags: [CATALOGUE_TAG], revalidate: seconds(120) },
)
const cachedFacts = unstable_cache(() => publicRpc<Facts>('creed_facts', {}), ['facts'], {
  tags: [FACTS_TAG],
  revalidate: seconds(60),
})
const cachedHome = unstable_cache(
  (area: string | null) => publicRpc<HomeFeed>('home_feed', { p_area: area }),
  ['home'],
  { tags: [CATALOGUE_TAG], revalidate: seconds(60) },
)
type Page<T> = { items: T[]; more: boolean; close?: boolean }
const cachedBrowse = unstable_cache(
  (args: Record<string, unknown>) => publicRpc<Page<ProductCard>>('browse_products', args),
  ['browse'],
  { tags: [CATALOGUE_TAG], revalidate: seconds(30) },
)
const cachedShops = unstable_cache(
  (args: Record<string, unknown>) => publicRpc<Page<ShopCard>>('browse_vendors', args),
  ['shops'],
  { tags: [CATALOGUE_TAG], revalidate: seconds(30) },
)

type SitemapPart = {
  parts: number
  shops: { slug: string; at: string }[]
  products: { id: string; at: string }[]
}
const cachedSitemap = unstable_cache(
  (part: number) => publicRpc<Partial<SitemapPart>>('sitemap_entries', { p_part: part }),
  ['sitemap'],
  { tags: [CATALOGUE_TAG], revalidate: seconds(3600) },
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
export const getProduct = cache(async (id: string, area: string | null) =>
  z.uuid().safeParse(id).success
    ? safe(() => publicRpc<ProductPage | null>('get_product', { p_product: id, p_area: area }))
    : null,
)
export const getShop = cache(async (slug: string, area: string | null) =>
  /^[a-z0-9-]{2,80}$/.test(slug)
    ? safe(() => publicRpc<ShopPage | null>('get_shop', { p_slug: slug, p_area: area }))
    : null,
)
export const productCards = (ids: string[], area: string | null) =>
  safe(() => publicRpc<ProductCard[]>('product_cards', { p_ids: ids.slice(0, 24), p_area: area }))

export const suggest = unstable_cache(
  (q: string) => publicRpc<Suggestions>('search_suggest', { p_q: q }),
  ['suggest'],
  { tags: [CATALOGUE_TAG], revalidate: seconds(120) },
)

/** Slows down anyone who searches far more than a person can. Returns false when the limit is reached. */
export const allowSearch = async () => rateLimit(`search:ip:${await clientIp()}`, 60, 90)

/** Remembers what was searched and how much was found, so the owner can see what people want and cannot buy yet. */
export function noteSearch(q: string, found: number, area: string | null) {
  after(async () => {
    await createSupabaseServiceClient().rpc('search_note', {
      p_q: q,
      p_found: found,
      p_area: area,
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
  const who = await loadPrincipal()
  if (!who.authenticated || !who.roles.includes('customer')) return null
  const { data, error } = await (await createSupabaseServerClient()).rpc(fn, args)
  return error ? null : (data as T)
}
/** The items this person saved, so their hearts show filled. Empty for visitors. */
export const savedIds = cache(
  async () => new Set((await mine<string[] | null>('wishlist_ids')) ?? []),
)
export const buyAgain = async (area: string | null, limit = 8) =>
  (await mine<ProductCard[]>('buy_again', { p_area: area, p_limit: limit })) ?? []
export const savedItems = async (area: string | null) =>
  (await mine<(ProductCard & { saved_price_kobo?: number | null })[]>('wishlist_list', {
    p_area: area,
  })) ?? []
export const followedShops = async (area: string | null) =>
  (await mine<ShopCard[]>('my_followed_shops', { p_area: area })) ?? []
export async function followState(vendor: string) {
  const { data } = await (
    await createSupabaseServerClient()
  ).rpc('shop_follow_state', { p_vendor: vendor })
  return (data as { following: boolean; followers: number } | null) ?? null
}

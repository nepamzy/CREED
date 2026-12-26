'use server'

import { readPacks } from '@/lib/packs'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { STARTER_ITEMS, type StarterItem } from '@/lib/starter-catalogue'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import {
  dbFailed,
  done,
  failed,
  nairaToKobo,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'
import { listCategories } from '@/server/modules/shop/queries'
import { DEAL_DAYS, dealEnd, parseItem } from './item-details'
import { MAX_CHOICES } from './kinds'
import { jpegFrom, myShop, shopChanged } from './my-shop'

const uuid = z.uuid()
const PHOTO_BYTES = 350_000
type Db = Awaited<ReturnType<typeof createSupabaseServerClient>>

/** The main photo is slot 0; slots 1 to 4 are the extra ones. */
async function savePhotos(sb: Db, product: string, fd: FormData): Promise<boolean> {
  let fine = true
  for (const slot of [0, 1, 2, 3, 4]) {
    const sent = fd.get(`photo${slot}`)
    if (sent) {
      const jpeg = jpegFrom(sent, PHOTO_BYTES)
      const r = jpeg
        ? slot === 0
          ? await sb.rpc('vendor_set_product_image', { p_product: product, p_jpeg: jpeg })
          : await sb.rpc('product_photo_set', { p_product: product, p_slot: slot, p_jpeg: jpeg })
        : null
      if (!r || r.error) fine = false
    } else if (fd.get(`drop${slot}`) === '1') {
      const r =
        slot === 0
          ? await sb.rpc('vendor_remove_product_image', { p_product: product })
          : await sb.rpc('product_photo_remove', { p_product: product, p_slot: slot })
      if (r.error) fine = false
    }
  }
  return fine
}

/** The photos of the flavours or colours, by their place in the first choice. */
async function saveKindPhotos(sb: Db, product: string, fd: FormData): Promise<boolean> {
  let fine = true
  for (let place = 0; place < MAX_CHOICES; place++) {
    const sent = fd.get(`kindPhoto${place}`)
    if (!sent && fd.get(`kindDrop${place}`) !== '1') continue
    const jpeg = sent ? jpegFrom(sent, PHOTO_BYTES) : null
    const r =
      sent && !jpeg
        ? null
        : await sb.rpc('product_kind_photo_set', {
            p_product: product,
            p_place: place,
            p_jpeg: jpeg,
          })
    if (!r || r.error) fine = false
  }
  return fine
}

/** Adds an item or saves its changes, with its photos and its prices for buying more. */
export async function saveItemAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop()
  if ('state' in me) return me.state
  const parsed = parseItem(fd, { categories: await listCategories() })
  if (!parsed.ok) return failed(parsed.error, parsed.field)
  const i = parsed.item
  const packs = readPacks(fd)
  if ('error' in packs) return failed(packs.error, 'pack')
  const id = text(fd, 'productId', 40)
  const old = uuid.safeParse(id).success ? id : null
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('product_upsert', {
    p_vendor: me.shop.id,
    p_product: old,
    p_name: i.name,
    p_description: i.description,
    p_price: i.priceKobo,
    p_section: i.section,
    p_available: i.available,
    p_stock: i.stock,
    p_options: i.groups,
    p_category: i.categoryId,
    p_condition: i.condition,
    p_unit: i.unit,
    p_kinds: i.kinds,
    p_halves: i.halves,
    p_keep_stock: old !== null && i.keepStock,
  })
  if (error) {
    // the database's own words (never the item's text), so a failure can be traced from the log
    logger.warn('item not saved', {
      code: error.code,
      msg: String(error.message ?? '').slice(0, 120),
    })
    return dbFailed(error, 'Check the name, the price and the choices, then try again.')
  }
  const product = old ?? String(data)
  const packed = await sb.rpc('product_packs_set', {
    p_product: product,
    p_item: packs.item,
    p_sizes: packs.sizes,
  })
  const sized = await sb.rpc('product_set_size', { p_product: product, p_size: i.size })
  const bulk = await sb.rpc('product_set_bulk', { p_product: product, p_rows: i.bulk })
  const photos =
    (await savePhotos(sb, product, fd)) &&
    (i.kinds.length === 0 || (await saveKindPhotos(sb, product, fd)))
  shopChanged(me.shop, product)
  if (!old) redirect(`/vendor/catalogue/${product}?new=${photos ? 1 : 'photo'}`)
  if (sized.error) return dbFailed(sized.error, 'The item is saved, but not how big it is.')
  if (packed.error)
    return dbFailed(packed.error, 'The item is saved, but not how many come in one.')
  if (bulk.error) return dbFailed(bulk.error, 'The item is saved, but not the prices for more.')
  if (!photos) return failed('The item is saved, but one photo is not. Try another picture.')
  return done('Saved. Customers see it now.')
}

/** The on/off switch in the list. */
export async function setAvailableAction(product: string, on: boolean): Promise<ActionState> {
  const me = await myShop()
  if ('state' in me) return me.state
  if (!uuid.safeParse(product).success) return failed('That item was not found.')
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('product_set_availability', { p_product: product, p_available: on })
  if (error) return dbFailed(error, 'We could not change that. Try again.')
  shopChanged(me.shop, product)
  return { ok: true }
}

export async function removeItemAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop()
  if ('state' in me) return me.state
  const id = text(fd, 'productId', 40)
  if (!uuid.safeParse(id).success) return failed('That item was not found.')
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('product_archive', { p_product: id })
  if (error) return dbFailed(error, 'We could not remove it. Try again.')
  shopChanged(me.shop, id)
  redirect('/vendor/catalogue?removed=1')
}

// ---------------------------------------------------------------- deals
export async function setDealAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop()
  if ('state' in me) return me.state
  const id = text(fd, 'productId', 40)
  if (!uuid.safeParse(id).success) return failed('That item was not found.')
  const price = nairaToKobo(text(fd, 'dealPrice', 20))
  if (price === null || price < 1)
    return failed('Enter the deal price in naira, for example 1200.', 'dealPrice')
  const days = Number(text(fd, 'days', 3))
  if (!(DEAL_DAYS as readonly number[]).includes(days))
    return failed('Choose how long the deal runs.', 'days')
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('product_set_deal', {
    p_product: id,
    p_price_kobo: price,
    p_starts: null,
    p_ends: dealEnd(days).toISOString(),
  })
  if (error)
    return dbFailed(error, 'We could not start the deal. Try again.', {
      deal_too_small: 'dealPrice',
    })
  shopChanged(me.shop, id)
  return done('The deal is on. It shows on the deals page within a minute.')
}

export async function endDealAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop()
  if ('state' in me) return me.state
  const id = text(fd, 'productId', 40)
  if (!uuid.safeParse(id).success) return failed('That item was not found.')
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('product_clear_deal', { p_product: id })
  if (error) return dbFailed(error, 'We could not end the deal. Try again.')
  shopChanged(me.shop, id)
  return done('The deal is over. The usual price is back.')
}

// ---------------------------------------------------------------- the ready-made list
const MAX_PICKS = 20

/** The shop types a price next to the items it sells in our list. Each one goes on sale at once, with its photo. */
export async function addFromListAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop()
  if ('state' in me) return me.state
  const slugs = [...new Set(fd.getAll('pick').map(String))]
  if (slugs.length === 0) return failed('Type a price next to what you sell.')
  if (slugs.length > MAX_PICKS) return failed(`Add up to ${MAX_PICKS} items at a time.`)
  const [sb, categories] = await Promise.all([createSupabaseServerClient(), listCategories()])
  const picked: { item: StarterItem; price: number }[] = []
  for (const slug of slugs) {
    const item = STARTER_ITEMS.find((i) => i.slug === slug)
    if (!item) continue
    const price = nairaToKobo(text(fd, `price:${slug}`, 20))
    if (price === null || price < 1)
      return failed(`Check the price of ${item.name}.`, `price:${slug}`)
    picked.push({ item, price })
  }
  let photos = true
  for (const { item, price } of picked) {
    const { data, error } = await sb.rpc('product_upsert', {
      p_vendor: me.shop.id,
      p_product: null,
      p_name: item.name,
      p_description: item.description,
      p_price: price,
      p_section: item.section,
      p_available: true,
      p_stock: null,
      p_options: [],
      p_category: categories.find((c) => c.slug === item.category)?.id ?? null,
      p_condition: 'new',
      p_unit: '',
    })
    if (error) return dbFailed(error, `We could not add ${item.name}.`)
    const jpeg = jpegFrom(fd.get(`image:${item.slug}`), PHOTO_BYTES)
    if (!jpeg) continue
    const r = await sb.rpc('vendor_set_product_image', { p_product: String(data), p_jpeg: jpeg })
    if (r.error) photos = false
  }
  shopChanged()
  const n = picked.length
  return done(
    `${n} ${n === 1 ? 'item is' : 'items are'} on sale now.${photos ? '' : ' One photo did not arrive; add it on the item.'}`,
  )
}

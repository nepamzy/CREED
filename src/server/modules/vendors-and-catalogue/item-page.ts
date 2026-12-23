import 'server-only'
import { facts, listCategories } from '@/server/modules/shop/queries'
import { shopItems, shopMoney } from './shop-desk'
import type { MyVendor } from './types'

/** What the item form needs around the item itself: categories with the shop's own first, headings in use, and Creed's share. */
export async function itemFormData(vendor: MyVendor) {
  const [categories, items, money, f] = await Promise.all([
    listCategories(),
    shopItems(vendor.id),
    shopMoney(vendor.id),
    facts(),
  ])
  const mine = new Set(vendor.category_ids ?? [])
  const main = categories.find((c) => c.slug === vendor.category_slug)?.id ?? null
  if (main) mine.add(main)
  return {
    categories: categories.map((c) => ({ id: c.id, name: c.name, mine: mine.has(c.id) })),
    mainCategory: main,
    sections: [
      ...new Set((items?.rows ?? []).map((i) => i.section).filter((s): s is string => Boolean(s))),
    ],
    commissionBps: money?.rates.commission_bps ?? f?.commission_bps ?? 500,
    boost: f?.boost ?? false,
  }
}

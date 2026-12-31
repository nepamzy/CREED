import { readPremises, type Premises } from '@/lib/upfront'
import { contactIn, NO_CONTACTS, NOT_CREED, soundsLikeCreed } from '@/lib/contact-in-text'
import type { Refused } from '@/server/modules/identity-and-access/signup-details'

/** What a shop tells us about itself, on the sign-up page and on the application page alike. */
export type ShopDetails = {
  businessName: string
  description: string
  /** The street address, or the spot where orders are collected. */
  pickup: string
  areaId: string
  /** Every shop brings its own orders: with its rider, or in person. */
  deliveryBy: 'shop'
  /** The first category chosen is the main one. */
  main: string
  extras: string[]
  other: string | null
  /** a shop with a door one can walk to, which may ask for money before delivery */
  premises?: Premises | null
  /** The code of the person who brought this shop, if it gave one. */
  referral?: string | null
}

export const MAX_CATEGORIES = 9
const line = (v: FormDataEntryValue | null, max: number) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)

/** Reads and checks the shop part of a form. Pure: the caller supplies the live categories and areas. */
export function parseShopDetails(
  fd: FormData,
  known: { categories: { id: string; slug: string }[]; areas: { id: string }[] },
): { ok: true; shop: ShopDetails } | Refused {
  const no = (field: string, error: string): Refused => ({ ok: false, field, error })
  const businessName = line(fd.get('businessName'), 80)
  if (businessName.length < 2) return no('businessName', 'Enter the name of your shop.')
  if (soundsLikeCreed(businessName)) return no('businessName', NOT_CREED)
  if (contactIn(businessName)) return no('businessName', NO_CONTACTS)

  const ids = [...new Set(fd.getAll('category').map(String))]
  const slugs = new Map(known.categories.map((c) => [c.id, c.slug]))
  if (ids.length === 0 || !ids.every((id) => slugs.has(id)))
    return no('category', 'Choose what your shop sells.')
  if (ids.length > MAX_CATEGORIES)
    return no('category', `Choose up to ${MAX_CATEGORIES}. You can sell more later.`)
  let other: string | null = null
  if (ids.some((id) => slugs.get(id) === 'other')) {
    other = line(fd.get('otherCategory'), 60)
    if (other.length < 3) return no('otherCategory', 'Tell us what else your shop sells.')
    if (contactIn(other)) return no('otherCategory', NO_CONTACTS)
  }

  const description = String(fd.get('description') ?? '')
    .trim()
    .slice(0, 500)
  if (description.length < 10)
    return no('description', 'Say a little more about what you sell (10 letters or more).')
  if (contactIn(description)) return no('description', NO_CONTACTS)
  const areaId = String(fd.get('areaId') ?? '')
  if (!known.areas.some((a) => a.id === areaId))
    return no('areaId', 'Choose the area your shop is in.')
  const pickup = line(fd.get('pickup'), 200)
  if (pickup.length < 3) return no('pickup', 'Enter the address where orders are collected.')
  if (contactIn(pickup)) return no('pickup', NO_CONTACTS)
  const where = readPremises(fd)
  if ('error' in where) return no(where.field, where.error)
  if (where.premises && contactIn(where.premises.address)) return no('shopAddress', NO_CONTACTS)
  return {
    ok: true,
    shop: {
      premises: where.premises,
      referral:
        String(fd.get('referral') ?? '')
          .trim()
          .slice(0, 40) || null,
      businessName,
      description,
      pickup,
      areaId,
      deliveryBy: 'shop',
      main: ids[0]!,
      extras: ids.slice(1),
      other,
    },
  }
}

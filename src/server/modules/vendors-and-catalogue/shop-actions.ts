'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'
import { parseAutoReady } from '@/lib/auto-ready'
import { normalizePhone } from '@/lib/phone'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import {
  dbFailed,
  done,
  failed,
  int,
  nairaToKobo,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'
import { listAreas, listCategories } from '@/server/modules/shop/queries'
import { buildHoursJson } from './hours'
import { jpegFrom, myShop, shopChanged } from './my-shop'
import { shopSettings } from './shop-desk'
import { MAX_CATEGORIES } from './shop-details'

const uuid = z.uuid()

/** Stops new orders for a while, or takes them again. Orders already placed still have to be handled. */
export async function pauseShopAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop()
  if ('state' in me) return me.state
  const paused = fd.get('paused') === '1'
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('vendor_set_temporarily_closed', { p_vendor: me.shop.id, p_closed: paused })
  if (error) return dbFailed(error, 'We could not change that. Try again.')
  shopChanged()
  return done(paused ? 'Paused. Nobody can order until you open again.' : 'You are open again.')
}

export async function saveAboutAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop('owner')
  if ('state' in me) return me.state
  const description = text(fd, 'description', 500)
  if (description.length < 10)
    return failed('Tell customers about your shop in a sentence or two.', 'description')
  const phone = normalizePhone(text(fd, 'phone', 30))
  if (!phone) return failed('Enter a phone number customers can call, like 0803 123 4567.', 'phone')
  const prep = int(fd, 'prep')
  if (prep === null || prep < 1 || prep > 240)
    return failed('Enter how many minutes you need, from 1 to 240.', 'prep')
  const { shop } = await shopSettings(me.shop.id)
  if (!shop) return failed('Your shop was not found.')
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('vendor_update_profile', {
    p_vendor: me.shop.id,
    p_description: description,
    p_phone: phone,
    p_pickup: shop.pickup_location_text,
    p_prep: prep,
  })
  if (error) return dbFailed(error, 'We could not save that. Try again.')
  shopChanged()
  return done('Saved.')
}

/** Where the shop is. The pin gives fair delivery prices and brings riders to the right door. */
export async function savePlaceAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop('owner')
  if ('state' in me) return me.state
  const area = text(fd, 'areaId', 40)
  if (!(await listAreas()).some((a) => a.id === area))
    return failed('Choose the area your shop is in.', 'areaId')
  const address = text(fd, 'pickup', 200)
  if (address.length < 3) return failed('Write the address of your shop.', 'pickup')
  const lat = Number(text(fd, 'lat', 20))
  const lng = Number(text(fd, 'lng', 20))
  const pinned = Boolean(text(fd, 'lat', 20)) && Number.isFinite(lat) && Number.isFinite(lng)
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('vendor_set_location', {
    p_vendor: me.shop.id,
    p_area: area,
    p_address: address,
    p_lat: pinned ? lat : null,
    p_lng: pinned ? lng : null,
  })
  if (error) return dbFailed(error, 'We could not save the place. Try again.')
  shopChanged()
  return done(pinned ? 'Saved, with your pin on the map.' : 'Saved.')
}

export async function saveDeliveryAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop('owner')
  if ('state' in me) return me.state
  const by = 'shop'
  const money = (key: string) => {
    const typed = text(fd, key, 20)
    return typed === '' ? null : nairaToKobo(typed)
  }
  const fee = money('fee')
  if (fee === null)
    return failed('Enter your delivery fee in naira. Write 0 if delivery is free.', 'fee')
  const free = money('freeOver')
  if (text(fd, 'freeOver', 20) !== '' && (free === null || free < 100_000))
    return failed('Free delivery can start at ₦1,000 or more. Leave it empty for none.', 'freeOver')
  const km = int(fd, 'maxKm')
  if (text(fd, 'maxKm', 5) !== '' && (km === null || km < 1 || km > 60))
    return failed(
      'Enter how far you deliver, from 1 to 60 km. Leave it empty for no limit.',
      'maxKm',
    )
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('vendor_set_delivery', {
    p_vendor: me.shop.id,
    p_by: by,
    p_fee_kobo: fee,
    p_max_km: km,
    p_free_over_kobo: free,
  })
  if (error) return dbFailed(error, 'We could not save that. Try again.')
  shopChanged()
  return done('Saved. New orders use it.')
}

export async function saveHoursAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop('owner')
  if ('state' in me) return me.state
  const built = buildHoursJson(fd)
  if ('error' in built) return failed(built.error)
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('vendor_set_hours', { p_vendor: me.shop.id, p_hours: built.hours })
  if (error) return dbFailed(error, 'We could not save the hours. Try again.')
  shopChanged()
  return done('Opening hours saved.')
}

/** What the shop sells. The first category is the main one. */
export async function saveShopCategoriesAction(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const me = await myShop('owner')
  if ('state' in me) return me.state
  const categories = await listCategories()
  const chosen = [...new Set(fd.getAll('category').map(String))].filter((id) =>
    categories.some((c) => c.id === id),
  )
  if (chosen.length === 0) return failed('Choose at least one.', 'category')
  if (chosen.length > MAX_CATEGORIES) return failed(`Choose up to ${MAX_CATEGORIES}.`, 'category')
  const other = text(fd, 'otherCategory', 60)
  const needsOther = chosen.includes(categories.find((c) => c.slug === 'other')?.id ?? '')
  if (needsOther && other.length < 3)
    return failed('Say what else you sell, in a few words.', 'otherCategory')
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('vendor_set_categories', {
    p_vendor: me.shop.id,
    p_main: chosen[0],
    p_extra: chosen.slice(1),
    p_other: needsOther ? other : null,
  })
  if (error) return dbFailed(error, 'We could not save that. Try again.')
  shopChanged()
  return done('Saved.')
}

export async function saveAutoReadyAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop('owner')
  if ('state' in me) return me.state
  const auto = parseAutoReady(fd)
  if (!auto.ok) return failed(auto.error)
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('vendor_set_auto_ready', {
    p_vendor: me.shop.id,
    p_enabled: auto.value.enabled,
    p_minutes: auto.value.minutes,
  })
  if (error) return dbFailed(error, 'We could not save that. Try again.')
  refresh()
  return done(auto.value.enabled ? 'On. Orders become ready by themselves.' : 'Off.')
}

/** The wide picture on top of the shop, already shrunk in the browser. */
export async function saveBannerAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop('owner')
  if ('state' in me) return me.state
  const sb = await createSupabaseServerClient()
  if (fd.get('remove') === '1') {
    const { error } = await sb.rpc('vendor_remove_banner', { p_vendor: me.shop.id })
    if (error) return dbFailed(error, 'We could not remove it. Try again.')
    shopChanged()
    return done('The picture is gone.')
  }
  const jpeg = jpegFrom(fd.get('banner'), 450_000)
  if (!jpeg) return failed('That picture could not be used. Try another one.')
  const { error } = await sb.rpc('vendor_set_banner', { p_vendor: me.shop.id, p_jpeg: jpeg })
  if (error) return dbFailed(error, 'We could not save the picture. Try again.')
  shopChanged()
  return done('Your picture is up.')
}

// ---------------------------------------------------------------- people in the shop
export async function addStaffAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop('owner')
  if ('state' in me) return me.state
  const email = z.email().safeParse(text(fd, 'email', 254))
  if (!email.success) return failed('Enter their email address.', 'email')
  if (!(await rateLimit(`staff:${me.userId}`, 3600, 20)))
    return failed('Too many tries. Wait an hour and try again.')
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('vendor_add_staff', { p_vendor: me.shop.id, p_email: email.data })
  if (error) return dbFailed(error, 'We could not ask them. Try again.')
  refresh()
  // the same answer whether or not the person has an account, so this cannot be used to look people up
  return done('If they have a Creed account, they get a message and can say yes under Account.')
}

export async function removeStaffAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop('owner')
  if ('state' in me) return me.state
  const user = text(fd, 'userId', 40)
  if (!uuid.safeParse(user).success) return failed('That person was not found.')
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('vendor_remove_staff', { p_vendor: me.shop.id, p_user: user })
  if (error) return dbFailed(error, 'We could not remove them. Try again.')
  refresh()
  return done('Removed. They can no longer open your shop.')
}

// ---------------------------------------------------------------- the shop's own riders
export type RiderCodeState = ActionState & { code?: string; expiresAt?: string }

/** A code for a new rider. It works once and lasts ten minutes. */
export async function generateRiderCodeAction(_p: RiderCodeState): Promise<RiderCodeState> {
  const me = await myShop('owner')
  if ('state' in me) return me.state
  if (!(await rateLimit(`vendor-rider-code:${me.userId}`, 3600, 20)))
    return failed('Too many codes. Wait an hour and try again.')
  const { data, error } = await (
    await createSupabaseServerClient()
  ).rpc('vendor_rider_code_generate', { p_vendor: me.shop.id })
  if (error) return dbFailed(error, 'We could not make a code. Try again.')
  const made = data as { code: string; expires_at: string }
  refresh()
  return { ok: true, code: made.code, expiresAt: made.expires_at }
}

export async function removeVendorRiderAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop('owner')
  if ('state' in me) return me.state
  const id = text(fd, 'riderId', 40)
  if (!uuid.safeParse(id).success) return failed('That rider was not found.')
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('vendor_rider_revoke', { p_vendor: me.shop.id, p_id: id })
  if (error) return dbFailed(error, 'We could not remove them. Try again.')
  refresh()
  return done('Removed. They no longer deliver for you.')
}

/** Which rider receives the delivery money when a customer pays. */
export async function setDeliveryRiderAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop('owner')
  if ('state' in me) return me.state
  const rider = text(fd, 'riderId', 40)
  if (rider && !uuid.safeParse(rider).success) return failed('That rider was not found.')
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('vendor_set_delivery_rider', { p_vendor: me.shop.id, p_rider: rider || null })
  if (error) return dbFailed(error, 'We could not save that. Try again.')
  refresh()
  return done('Saved.')
}

/** Which of the shop's riders takes an order. Nobody chosen means any of them can. */
export async function assignRiderAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop()
  if ('state' in me) return me.state
  const order = text(fd, 'orderId', 40)
  const rider = text(fd, 'riderId', 40)
  if (!uuid.safeParse(order).success) return failed('That order was not found.')
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('vendor_assign_rider', {
    p_order: order,
    p_rider: uuid.safeParse(rider).success ? rider : null,
  })
  if (error) return dbFailed(error, 'We could not change the rider. Try again.')
  refresh()
  return done(rider ? 'We have told your rider.' : 'Any of your riders can take it now.')
}

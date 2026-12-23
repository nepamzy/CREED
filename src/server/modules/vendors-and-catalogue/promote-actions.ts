'use server'

import { redirect } from 'next/navigation'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { startBoostPayment } from '@/server/modules/payments/start'
import {
  dbFailed,
  done,
  failed,
  gate,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { myShop, shopChanged } from './my-shop'
import { parsePromo } from './promo-details'
import { promoList } from './shop-desk'

const uuid = z.uuid()

/** Whose codes these are: the shop's own, or Creed's when an administrator works on the offers page. */
async function whose(fd: FormData): Promise<{ vendor: string | null } | { state: ActionState }> {
  if (fd.get('owner') === 'creed') {
    const g = await gate({ roles: ['platform_admin'], aal: 'aal2' })
    return 'state' in g ? g : { vendor: null }
  }
  const me = await myShop('owner')
  return 'state' in me ? me : { vendor: me.shop.id }
}

export async function savePromoAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const w = await whose(fd)
  if ('state' in w) return w.state
  const parsed = parsePromo(fd, { creed: w.vendor === null })
  if (!parsed.ok) return failed(parsed.error, parsed.field)
  const p = parsed.promo
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('promo_save', {
    p_vendor: w.vendor,
    p_id: null,
    p_code: p.code,
    p_kind: p.kind,
    p_percent_bps: p.percentBps,
    p_amount_kobo: p.amountKobo,
    p_max_discount_kobo: p.maxDiscountKobo,
    p_min_spend_kobo: p.minSpendKobo,
    p_starts: null,
    p_ends: p.ends,
    p_max_uses: p.maxUses,
    p_per_customer: p.perCustomer,
    p_first_order_only: p.firstOrderOnly,
    p_active: true,
  })
  if (error)
    return dbFailed(error, 'We could not make the code. Try again.', { code_taken: 'code' })
  shopChanged()
  return done(`${p.code} works now. Tell your customers.`)
}

/** Switches a code off, or on again. Everything else about it stays the same. */
export async function switchPromoAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const w = await whose(fd)
  if ('state' in w) return w.state
  const id = text(fd, 'id', 40)
  const old = (await promoList(w.vendor)).find((x) => x.id === id)
  if (!old) return failed('That code was not found.')
  const on = fd.get('on') === '1'
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('promo_save', {
    p_vendor: w.vendor,
    p_id: old.id,
    p_code: old.code,
    p_kind: old.kind,
    p_percent_bps: old.percent_bps,
    p_amount_kobo: old.amount_kobo,
    p_max_discount_kobo: old.max_discount_kobo,
    p_min_spend_kobo: old.min_spend_kobo,
    p_starts: old.starts_at,
    p_ends: old.ends_at,
    p_max_uses: old.max_uses,
    p_per_customer: old.per_customer,
    p_first_order_only: old.first_order_only,
    p_active: on,
  })
  if (error) return dbFailed(error, 'We could not change the code. Try again.')
  shopChanged()
  return done(on ? `${old.code} works again.` : `${old.code} is off.`)
}

// ---------------------------------------------------------------- sponsored places
export async function buyBoostAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop('owner')
  if ('state' in me) return me.state
  const product = text(fd, 'productId', 40)
  if (!uuid.safeParse(product).success) return failed('Choose an item.', 'productId')
  const days = Number(text(fd, 'days', 3))
  if (![1, 3, 7, 14, 30].includes(days)) return failed('Choose how many days.', 'days')
  if (!(await rateLimit(`boost:${me.userId}`, 3600, 30)))
    return failed('Too many tries. Wait an hour and try again.')
  if (fd.get('pay') === 'balance') {
    const { error } = await (
      await createSupabaseServerClient()
    ).rpc('boost_from_balance', { p_product: product, p_days: days })
    if (error) return dbFailed(error, 'We could not start it. Try again.')
    shopChanged()
    return done('It is at the top now, paid from your balance.')
  }
  const paid = await startBoostPayment(me.userId, product, days)
  if ('error' in paid) return failed(paid.error)
  redirect(paid.url)
}

export async function stopBoostAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop()
  if ('state' in me) return me.state
  const id = text(fd, 'id', 40)
  if (!uuid.safeParse(id).success) return failed('That was not found.')
  const { error } = await (await createSupabaseServerClient()).rpc('boost_stop', { p_boost: id })
  if (error) return dbFailed(error, 'We could not stop it. Try again.')
  shopChanged()
  return done('Stopped.')
}

'use server'

import { refresh, revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { addToBag, bagCount, lineKey, setInBag, type BagLine } from '@/lib/bag'
import { describeProblem, describeProblems, friendlyDbError, parseProblems } from '@/lib/db-errors'
import { mockPaymentsAllowed, paystackConfig } from '@/lib/env'
import { createSupabasePublicClient } from '@/lib/supabase/public'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { saveAddress } from '@/server/modules/customer/addresses'
import { notifyAdmin } from '@/server/modules/engagement/admin-alerts'
import { kickDispatch } from '@/server/modules/engagement/dispatch'
import { hasSignature, saveSignature } from '@/server/modules/identity-and-access/identity'
import { crowdLimit, rateLimit } from '@/server/modules/identity-and-access/security'
import { startCheckoutPayment } from '@/server/modules/payments/start'
import { noteBoostTap } from '@/server/modules/shop/queries'
import {
  dbFailed,
  failed,
  gate,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'
import { readBag, writeBag } from './bag-cookie'
import { cartOwner, checkoutPreview } from './queries'
import type { Cart, Checkout, CheckoutChoices, Fulfilment } from './types'

const uuid = z.uuid()
const TOO_MANY = 'Too many changes. Please wait a moment.'

export type AddResult = { ok: true; count: number } | { ok: false; error: string }
const no = (error: string): AddResult => ({ ok: false, error })

async function countInCart(): Promise<number> {
  const { data } = await (await createSupabaseServerClient()).rpc('cart_count')
  return Number(data ?? 0)
}

/** Puts an item in the cart and says how many pieces are in it now. Works before signing in: that cart lives in a cookie. */
export async function addToCartAction(input: {
  product: string
  quantity: number
  options?: string[]
  boost?: string | null
}): Promise<AddResult> {
  const line: BagLine = {
    product_id: String(input.product),
    quantity: Number(input.quantity),
    option_ids: (Array.isArray(input.options) ? input.options : []).slice(0, 40).map(String),
  }
  if (!uuid.safeParse(line.product_id).success) return no('That item was not found.')
  if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 100)
    return no('Choose how many you want.')
  if (!line.option_ids.every((o) => uuid.safeParse(o).success))
    return no('Choose again and try once more.')
  const owner = await cartOwner()
  if (!owner) return no('Shops, riders and staff cannot buy. Use a customer account.')
  if (input.boost) noteBoostTap(String(input.boost))

  if (owner === 'customer') {
    const sb = await createSupabaseServerClient()
    const { error } = await sb.rpc('cart_add_item', {
      p_product: line.product_id,
      p_qty: line.quantity,
      p_options: line.option_ids,
      p_replace: false,
    })
    if (error) return no(friendlyDbError(error))
    return { ok: true, count: await countInCart() }
  }

  if (!(await crowdLimit('bag', 600, 5000))) return no(TOO_MANY)
  const change = addToBag(await readBag(), line)
  if (!change.ok)
    return no('Your cart is full. Sign in to add more, or remove something you do not need.')
  // the database checks the choice, the stock and the price of this one line before it is kept
  const mine = change.lines.find((l) => lineKey(l) === lineKey(line))
  const { data, error } = await createSupabasePublicClient().rpc('price_guest_cart', {
    p_items: [mine],
  })
  const priced = data as Cart | null
  if (error || !priced || priced.empty) return no('That item is not available right now.')
  const problem = priced.groups[0]?.problems[0]
  if (problem) return no(describeProblem(problem))
  const lines = priced.groups[0]?.lines[0]?.halves
    ? change.lines.map((l) => (l === mine ? { ...l, halves: true as const } : l))
    : change.lines
  await writeBag(lines)
  return { ok: true, count: bagCount(lines) }
}

/** Changes how many of a line are wanted; 0 removes it. `line` is the cart line's id, or a visitor line's key. */
export async function setQuantityAction(line: string, quantity: number): Promise<AddResult> {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 100)
    return no('Choose how many you want.')
  const owner = await cartOwner()
  if (owner === 'customer') {
    if (!uuid.safeParse(line).success) return no('That item is no longer in your cart.')
    const sb = await createSupabaseServerClient()
    const { error } = await sb.rpc('cart_set_quantity', { p_item: line, p_qty: quantity })
    if (error) return no(friendlyDbError(error))
    refresh()
    return { ok: true, count: await countInCart() }
  }
  if (owner !== 'visitor') return no('Use a customer account to shop.')
  const next = setInBag(await readBag(), String(line), quantity)
  await writeBag(next)
  refresh()
  return { ok: true, count: bagCount(next) }
}

const cleanChoices = (raw: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(raw)
      .filter(([k]) => uuid.safeParse(k).success)
      .slice(0, 30)
      .map(([k, v]) => [k, v === 'pickup' ? 'pickup' : 'delivery'] as [string, Fulfilment]),
  )

/** The bill, worked out again by the database whenever the customer changes something at checkout. */
export async function previewCheckoutAction(c: CheckoutChoices): Promise<Checkout | null> {
  const g = await gate({ roles: ['customer'], aal: 'aal2' })
  if ('state' in g) return null
  if (!(await rateLimit(`quote:${g.who.userId}`, 600, 150))) return null
  return checkoutPreview({
    fulfilment: cleanChoices(c.fulfilment ?? {}),
    address: uuid.safeParse(c.address).success ? c.address : null,
    payAtDoor: c.payAtDoor === true,
    promo: c.promo ? String(c.promo).slice(0, 30) : null,
    useCredit: c.useCredit === true,
  })
}

export type CheckoutState = ActionState & { problems?: string[]; addressId?: string }

/** Places one order for every shop in the cart. A first-time customer also gives an address and a signature here. */
export async function placeOrdersAction(_p: CheckoutState, fd: FormData): Promise<CheckoutState> {
  const g = await gate({ roles: ['customer'], aal: 'aal2' })
  if ('state' in g) return g.state
  const userId = g.who.userId!
  const fulfilment = cleanChoices(
    Object.fromEntries(
      [...fd.entries()]
        .filter(([k]) => k.startsWith('fulfilment-'))
        .map(([k, v]) => [k.slice('fulfilment-'.length), v]),
    ),
  )
  const key = text(fd, 'key', 70)
  if (key.length < 8) return failed('Please reload the page and try again.')
  if (!(await rateLimit(`checkout:${userId}`, 600, 20)))
    return failed('Too many attempts. Please wait a few minutes.')

  let address = text(fd, 'address', 40)
  const wantsDelivery =
    Object.keys(fulfilment).length === 0 || Object.values(fulfilment).includes('delivery')
  if (wantsDelivery && !uuid.safeParse(address).success) {
    const saved = await saveAddress(fd)
    if ('error' in saved) return failed(saved.error)
    address = saved.id
  }
  if (!(await hasSignature(userId))) {
    if (!(await saveSignature(userId, String(fd.get('signature') ?? ''))))
      return {
        ...failed('Sign in the box, so nobody else can receive your order.'),
        addressId: address,
      }
  }

  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('create_orders', {
    p_choices: fulfilment,
    p_address: uuid.safeParse(address).success ? address : null,
    p_key: key,
    p_pod: fd.get('payment') === 'door',
    p_upfront: fd.get('upfront') === 'on',
    p_note: text(fd, 'note', 120) || null,
    p_promo: text(fd, 'promo', 30) || null,
    p_credit: fd.get('credit') === 'on',
  })
  if (error) {
    if (error.message === 'checkout_blocked') {
      const problems = describeProblems(parseProblems(error.details))
      return { error: problems[0] ?? friendlyDbError(error), problems, addressId: address }
    }
    return { ...dbFailed(error), addressId: address }
  }
  const made = data as { checkout_id: string; orders: { id: string; pay_on_delivery: boolean }[] }
  for (const o of made.orders) notifyAdmin({ type: 'order_placed', orderId: o.id })
  kickDispatch()
  revalidatePath('/orders')
  // paying now: straight on to the payment page. If that cannot be opened, the next page has the button to try again.
  if (made.orders.some((o) => !o.pay_on_delivery) && paystackConfig()) {
    const pay = await startCheckoutPayment(userId, made.checkout_id)
    if ('url' in pay) redirect(pay.url)
  }
  redirect(`/checkout/placed/${made.checkout_id}`)
}

/** Puts everything from an earlier order that can still be bought back in the cart. */
export async function orderAgainAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'orderId', 40)
  if (!uuid.safeParse(id).success) return failed('That order was not found.')
  const g = await gate({ roles: ['customer'], aal: 'aal2' })
  if ('state' in g) return g.state
  const { data, error } = await (
    await createSupabaseServerClient()
  ).rpc('order_again', {
    p_order: id,
  })
  if (error) return dbFailed(error)
  const r = data as { added: number; gone: string[] }
  if (r.added === 0) return failed('Nothing from this order can be bought right now.')
  redirect(r.gone.length > 0 ? `/cart?gone=${r.gone.length}` : '/cart')
}

/** Test payment: exists only when APP_ENV=local AND the database flag is on. Never real money. */
export async function mockPayAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'orderId', 40)
  if (!uuid.safeParse(id).success || !mockPaymentsAllowed())
    return failed('That is not possible here.')
  const g = await gate({ roles: ['customer'], aal: 'aal2' })
  if ('state' in g) return g.state
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('mock_pay_order', { p_order: id })
  if (error) return dbFailed(error)
  refresh()
  return { ok: true }
}

/** The same test payment, for every unpaid order of a checkout. */
export async function mockPayCheckoutAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = String(fd.get('checkoutId') ?? '')
  if (!uuid.safeParse(id).success || !mockPaymentsAllowed())
    return failed('That is not possible here.')
  const g = await gate({ roles: ['customer'], aal: 'aal2' })
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { data } = await sb
    .from('orders')
    .select('id')
    .eq('checkout_id', id)
    .eq('status', 'PENDING_PAYMENT')
  for (const o of data ?? []) {
    const { error } = await sb.rpc('mock_pay_order', { p_order: o.id })
    if (error) return dbFailed(error)
  }
  revalidatePath('/orders')
  redirect(`/checkout/placed/${id}`)
}

/** Cancels an order that was never paid. */
export async function cancelOrderAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'orderId', 40)
  if (!uuid.safeParse(id).success) return failed('That order was not found.')
  const g = await gate({ roles: ['customer'], aal: 'aal2' })
  if ('state' in g) return g.state
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('cancel_unpaid_order', { p_order: id })
  if (error) return dbFailed(error, 'This order cannot be cancelled any more.')
  refresh()
  return { ok: true }
}

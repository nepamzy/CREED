'use client'
import { payChargeKobo } from '@/lib/pay-charge'
import { upfrontKobo } from '@/lib/upfront'
import type { Upfront } from '@/server/modules/vendors-and-catalogue/premises'
import { inOneLine } from '@/lib/place-words'
import Link from '@/components/ui/link'
import { useActionState, useRef, useState, type ReactNode } from 'react'
import { SignaturePad } from '@/components/domain/signature-pad'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Input } from '@/components/ui/fields'
import { Icon } from '@/components/ui/icons'
import { Sheet } from '@/components/ui/sheet'
import { billLines, billTotals, grandTotal } from '@/lib/checkout-bill'
import { describeProblem } from '@/lib/db-errors'
import { formatNaira } from '@/lib/money'
import { distance } from '@/lib/shop-text'
import {
  placeOrdersAction,
  previewCheckoutAction,
  type CheckoutState,
} from '@/server/modules/cart-and-checkout/actions'
import type {
  Checkout,
  CheckoutChoices,
  CheckoutGroup,
  Fulfilment,
} from '@/server/modules/cart-and-checkout/types'
import { HERE } from '@/lib/places'
import type { Address } from '@/server/modules/customer/addresses'
import { pieces } from '@/lib/amount'
import type { Area } from '@/server/modules/shop/types'
import { AddressForm } from './address-form'
import { UseMyLocation } from './use-my-location'
import { Bill } from './bill'
import { ProductImage } from './photo'

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="border-t border-line pt-6 first:border-0 first:pt-0">
      <h2 className="mb-3.5 text-lg font-bold">{title}</h2>
      {children}
    </section>
  )
}

/** A big choice: one tap, and it is clear which one is on. */
function Choice({
  name,
  value,
  on,
  onPick,
  title,
  children,
  disabled,
}: {
  name: string
  value: string
  on: boolean
  onPick: () => void
  title: ReactNode
  children?: ReactNode
  disabled?: boolean
}) {
  return (
    <label
      className={cn(
        'flex min-h-16 cursor-pointer items-start gap-3 rounded-[1.1rem] px-4 py-3.5 has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-600',
        on ? 'bg-brand-50 inset-ring-2 inset-ring-brand-700' : 'inset-ring-[1.5px] inset-ring-line',
        disabled && 'cursor-not-allowed opacity-60',
      )}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={on}
        disabled={disabled}
        onChange={onPick}
        className="mt-1 size-4.5 shrink-0 accent-[var(--color-brand-700)] outline-none"
      />
      <span className="min-w-0">
        <span className="block font-bold leading-snug">{title}</span>
        {children && <span className="block text-[0.95rem] text-muted">{children}</span>}
      </span>
    </label>
  )
}

function AddressText({ a }: { a: Address }) {
  return (
    <>
      <b>{a.label}</b>
      <span className="block">{inOneLine(a.street, a.spot, a.area)}</span>
      {a.landmark && <span className="block text-sm text-muted">{a.landmark}</span>}
      {a.receiver_name && <span className="block text-sm text-muted">For {a.receiver_name}</span>}
      {!a.area_active && (
        <span className="block text-sm font-semibold text-danger-700">
          We do not deliver to {a.area} right now.
        </span>
      )}
    </>
  )
}

export function CheckoutForm({
  upfront = {},
  initial,
  start,
  addresses: first,
  areas,
  areaId,
  idempotencyKey,
  needsSignature,
  closed,
  canPayOnline,
  mapKey,
}: {
  initial: Checkout
  /** shops that may be paid before delivery, and the least they need */
  upfront?: Record<string, Upfront>
  start: CheckoutChoices
  addresses: Address[]
  areas: Area[]
  areaId: string | null
  idempotencyKey: string
  needsSignature: boolean
  /** The owner has paused ordering. */
  closed: boolean
  canPayOnline: boolean
  mapKey: string | null
}) {
  const [state, action, pending] = useActionState(placeOrdersAction, {} as CheckoutState)
  const [choices, setChoices] = useState(start)
  const [bill, setBill] = useState(initial)
  const [left, setLeft] = useState<CheckoutGroup[]>([])
  const [checking, setChecking] = useState(false)
  const [lost, setLost] = useState(false)
  const [addresses, setAddresses] = useState(first)
  const [sheet, setSheet] = useState<'list' | 'new' | null>(null)
  const [code, setCode] = useState('')
  const [codeOpen, setCodeOpen] = useState(false)
  const [signed, setSigned] = useState(false)
  const latest = useRef(0)

  /** Every change asks the server for the bill again; only the newest answer counts. */
  const change = async (next: CheckoutChoices) => {
    setChoices(next)
    const turn = ++latest.current
    setChecking(true)
    const b = await previewCheckoutAction(next).catch(() => null)
    if (turn !== latest.current) return
    setChecking(false)
    setLost(!b)
    if (b && !b.empty) setBill(b)
  }
  const pickAddress = (id: string) => {
    setSheet(null)
    void change({ ...choices, address: id })
  }
  const leaveOut = (g: CheckoutGroup) => {
    const fulfilment = { ...choices.fulfilment }
    delete fulfilment[g.vendor_id]
    setLeft((l) => [...l, g])
    void change({ ...choices, fulfilment })
  }
  const bringBack = (g: CheckoutGroup) => {
    setLeft((l) => l.filter((x) => x.vendor_id !== g.vendor_id))
    void change({
      ...choices,
      fulfilment: { ...choices.fulfilment, [g.vendor_id]: 'delivery' },
    })
  }

  const chosen = addresses.find((a) => a.id === choices.address) ?? null
  const wantsDelivery = Object.values(choices.fulfilment).includes('delivery')
  const needsAddress = wantsDelivery && !chosen
  const doorPossible = bill.door_enabled && bill.groups.some((g) => g.door_allowed)
  const doorOn = choices.payAtDoor && doorPossible // no choice to make: whatever can wait, waits
  const someNow = bill.groups.some((g) => g.pay_timing === 'now')
  const [inPart, setInPart] = useState(false)
  // only what would wait for delivery can be partly paid first
  const partly = doorOn
    ? bill.groups
        .filter((g) => g.pay_timing === 'door' && upfront[g.vendor_id])
        .map((g) => ({
          ...g,
          only: upfront[g.vendor_id]!.only,
          now: upfrontKobo(
            g.total_kobo,
            g.fulfilment === 'delivery' ? g.delivery_fee_kobo : 0,
            upfront[g.vendor_id]!.percent,
          ),
        }))
    : []
  // shops that take no other way are paid their part whatever is chosen
  const must = partly.filter((g) => g.only)
  const may = partly.filter((g) => !g.only)
  const due = inPart ? partly : must
  const firstOn = due.length > 0
  const words = (groups: typeof partly) =>
    groups
      .map(
        (g) =>
          `${g.vendor_name}: ${formatNaira(g.now)} now, ${formatNaira(g.total_kobo - g.now)} later`,
      )
      .join('. ')
  const blocked = bill.problems.length > 0
  const total = grandTotal(bill)
  // what leaves the customer now: the orders paid in full, and the first parts
  const nowKobo =
    bill.groups.filter((g) => g.pay_timing === 'now').reduce((n, g) => n + g.total_kobo, 0) +
    due.reduce((n, g) => n + g.now, 0)
  const nowTotal = firstOn ? nowKobo + payChargeKobo(nowKobo) : bill.pay_now_total_kobo
  const payNow = nowTotal > 0
  const unsigned = needsSignature && !signed
  const why = closed
    ? 'Orders are paused for now'
    : needsAddress
      ? 'Add your address first'
      : blocked
        ? 'Fix what is marked first'
        : null

  return (
    <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start">
      <div className="space-y-7">
        {wantsDelivery && (
          <Block title="Deliver to">
            <div className="mb-3 flex flex-wrap gap-2">
              {addresses
                .filter((a) => a.label !== HERE)
                .slice(0, 4)
                .map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => pickAddress(a.id)}
                    aria-pressed={a.id === choices.address}
                    className={cn(
                      'touch-target rounded-full px-4 font-semibold',
                      a.id === choices.address
                        ? 'bg-brand-700 text-white'
                        : 'bg-card inset-ring-[1.5px] inset-ring-line-strong/60 hover:bg-surface',
                    )}
                  >
                    {a.label}
                  </button>
                ))}
              <UseMyLocation
                areas={areas}
                addresses={addresses}
                chosen={chosen?.label === HERE}
                onSaved={(id, all) => {
                  setAddresses(all)
                  pickAddress(id)
                }}
              />
              {addresses.length > 0 && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setSheet('new')}>
                  <Icon name="plus" size={18} /> Add more
                </Button>
              )}
            </div>
            {chosen ? (
              <div className="flex items-start gap-3.5 rounded-[1.1rem] bg-surface px-4 py-4">
                <Icon name="pin" size={24} className="mt-0.5 shrink-0 text-brand-700" />
                <p className="min-w-0 flex-1">
                  <AddressText a={chosen} />
                </p>
                <Button type="button" variant="ghost" size="sm" onClick={() => setSheet('list')}>
                  Change
                </Button>
              </div>
            ) : (
              <>
                <p className="-mt-2 mb-4 text-muted">
                  You write this once. The delivery price shows as soon as it is saved.
                </p>
                <AddressForm
                  areas={areas}
                  areaId={areaId}
                  mapKey={mapKey}
                  submitLabel="Use this address"
                  onSaved={(id, all) => {
                    setAddresses(all)
                    pickAddress(id)
                  }}
                />
              </>
            )}
          </Block>
        )}

        <Sheet
          open={sheet !== null}
          title={sheet === 'new' ? 'New address' : 'Where should it go?'}
          onClose={() => setSheet(null)}
        >
          {sheet === 'list' && (
            <div className="space-y-2.5">
              {addresses.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => pickAddress(a.id)}
                  aria-pressed={a.id === choices.address}
                  className={cn(
                    'block w-full rounded-[1.1rem] px-4 py-3.5 text-left',
                    a.id === choices.address
                      ? 'bg-brand-50 inset-ring-2 inset-ring-brand-700'
                      : 'inset-ring-[1.5px] inset-ring-line hover:bg-surface',
                  )}
                >
                  <AddressText a={a} />
                </button>
              ))}
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                onClick={() => setSheet('new')}
              >
                <Icon name="plus" size={20} /> Add another address
              </Button>
              <p className="pt-1 text-sm text-muted">
                Change or remove addresses in your{' '}
                <Link href="/account/addresses" className="underline">
                  account
                </Link>
                .
              </p>
            </div>
          )}
          {sheet === 'new' && (
            <AddressForm
              areas={areas}
              areaId={areaId}
              mapKey={mapKey}
              submitLabel="Deliver here"
              onSaved={(id, all) => {
                setAddresses(all)
                pickAddress(id)
              }}
            />
          )}
        </Sheet>

        <form action={action} id="checkout" className="space-y-7">
          <input type="hidden" name="key" value={idempotencyKey} />
          <input
            type="hidden"
            name="address"
            value={wantsDelivery ? (choices.address ?? '') : ''}
          />
          {bill.promo?.ok && <input type="hidden" name="promo" value={bill.promo.code} />}

          {bill.groups.map((g) => {
            const how = (f: Fulfilment) =>
              void change({
                ...choices,
                fulfilment: { ...choices.fulfilment, [g.vendor_id]: f },
              })
            // a missing address is said once, at the top
            const problems = g.problems.filter((p) => p.code !== 'address_missing')
            return (
              <Block key={g.vendor_id} title={`From ${g.vendor_name}`}>
                <ul className="slide-row -mx-4 mb-4 auto-cols-max gap-3 px-4 sm:mx-0 sm:px-0">
                  {g.lines.map((l) => (
                    <li
                      key={l.item_id ?? l.product_id}
                      className="flex w-60 items-center gap-3 rounded-2xl bg-surface p-2"
                    >
                      <span className="block size-14 shrink-0 overflow-hidden rounded-xl">
                        <ProductImage
                          id={l.product_id}
                          photo={l.photo}
                          slot={l.photo_slot}
                          sizes="56px"
                        />
                      </span>
                      <span className="min-w-0 text-[0.95rem] leading-tight">
                        <span className="line-clamp-2 font-medium">{l.name}</span>
                        {l.options.length > 0 && (
                          <span className="line-clamp-1 text-sm text-muted">
                            {l.options.map((o) => o.name).join(', ')}
                          </span>
                        )}
                        <span className="text-sm text-muted">
                          {pieces(l.quantity, l.halves)} × {formatNaira(l.unit_price_kobo)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
                <fieldset>
                  <legend className="sr-only">How do you want to get it?</legend>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <Choice
                      name={`fulfilment-${g.vendor_id}`}
                      value="delivery"
                      on={g.fulfilment === 'delivery'}
                      onPick={() => how('delivery')}
                      disabled={!g.rider_available && g.fulfilment !== 'delivery'}
                      title={
                        g.fulfilment === 'delivery' && chosen
                          ? g.delivery_fee_kobo === 0
                            ? 'Free delivery'
                            : `Delivery, ${formatNaira(g.delivery_fee_kobo)}`
                          : 'Delivery'
                      }
                    >
                      {!g.rider_available
                        ? 'No rider yet'
                        : g.fulfilment === 'delivery' && g.distance_m !== null
                          ? `${distance(g.distance_m)} from the shop. ${g.to_free_kobo ? `Free if you add ${formatNaira(g.to_free_kobo)}.` : ''}`
                          : 'To your door'}
                    </Choice>
                    <Choice
                      name={`fulfilment-${g.vendor_id}`}
                      value="pickup"
                      on={g.fulfilment === 'pickup'}
                      onPick={() => how('pickup')}
                      title="I will collect it"
                    >
                      At the shop, free
                    </Choice>
                  </div>
                </fieldset>
                {problems.length > 0 && (
                  <div role="alert" className="mt-3 rounded-2xl bg-danger-50 px-4 py-3.5">
                    {problems.map((p, i) => (
                      <p
                        key={`${p.code}-${i}`}
                        className="flex gap-2 font-semibold text-danger-700"
                      >
                        <Icon name="alert" size={20} className="mt-0.5 shrink-0" />
                        {describeProblem(p)}
                      </p>
                    ))}
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {bill.groups.length > 1 && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => leaveOut(g)}
                        >
                          Order the rest, keep this for later
                        </Button>
                      )}
                      <Link
                        href="/cart"
                        className="touch-target inline-flex items-center px-2 font-bold underline"
                      >
                        Change my cart
                      </Link>
                    </div>
                  </div>
                )}
              </Block>
            )
          })}
          {left.length > 0 && (
            <ul className="space-y-2">
              {left.map((g) => (
                <li
                  key={g.vendor_id}
                  className="flex items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-2"
                >
                  <span className="min-w-0 truncate text-muted">
                    {g.vendor_name} stays in your cart
                  </span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => bringBack(g)}>
                    Add back
                  </Button>
                </li>
              ))}
            </ul>
          )}

          <Block title="How do you want to pay?">
            {/* what can wait, waits: the server is told so, there is nothing to choose */}
            {doorOn && <input type="hidden" name="payment" value="door" form="checkout" />}
            {inPart && may.length > 0 && (
              <input type="hidden" name="upfront" value="on" form="checkout" />
            )}
            {must.length > 0 && (
              <p className="mb-3 rounded-[1.1rem] bg-warning-50 px-4 py-3.5 font-semibold text-warning-700">
                Payment before delivery is required. {words(must)}.
              </p>
            )}
            {may.length > 0 && (
              <fieldset className="mb-3 space-y-2">
                <legend className="sr-only">When do you want to pay?</legend>
                {[false, true].map((now) => (
                  <label
                    key={String(now)}
                    className="flex min-h-11 cursor-pointer gap-3 rounded-[1.1rem] border border-line px-4 py-3 has-checked:border-brand-600 has-checked:bg-brand-50"
                  >
                    <input
                      type="radio"
                      name="when"
                      checked={inPart === now}
                      onChange={() => setInPart(now)}
                      className="mt-1 size-5 shrink-0 accent-brand-600"
                    />
                    <span>
                      <b className="block">
                        {!now
                          ? 'Pay on delivery'
                          : may.every((g) => upfront[g.vendor_id]!.percent === 100)
                            ? 'Pay before delivery'
                            : 'Pay part before delivery'}
                      </b>
                      <span className="block text-muted">
                        {now ? words(may) : 'Nothing to pay these shops now.'}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
            {firstOn ? null : doorOn ? (
              <div className="flex gap-3 rounded-[1.1rem] bg-surface px-4 py-3.5">
                <Icon name="card" size={24} className="mt-0.5 shrink-0 text-leaf-600" />
                <div>
                  <b>Nothing to pay now.</b>
                  {wantsDelivery ? (
                    <p className="text-muted">
                      You pay the delivery fee when the rider has your order, and for your things
                      when they reach you. The rider leaves once the fee is paid. Both in the app,
                      by card, bank transfer or USSD.
                    </p>
                  ) : (
                    <p className="text-muted">
                      You pay in the app when you collect it, by card, bank transfer or USSD.
                    </p>
                  )}
                  {someNow && (
                    <p className="mt-2 font-semibold">
                      {bill.groups
                        .filter((g) => g.pay_timing === 'now')
                        .map((g) => g.vendor_name)
                        .join(' and ')}{' '}
                      must be paid now, because very large orders are paid first.
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <p className="flex gap-3 rounded-[1.1rem] bg-surface px-4 py-3.5">
                <Icon name="card" size={24} className="mt-0.5 shrink-0 text-leaf-600" />
                <span>
                  <b>Pay now by card, bank transfer or USSD.</b>
                  {bill.door_enabled &&
                    bill.groups.some((g) => g.total_kobo > bill.door_max_kobo) && (
                      <span className="block font-semibold">
                        Orders above {formatNaira(bill.door_max_kobo)} cannot be paid on delivery.
                      </span>
                    )}
                  <span className="block text-muted">
                    If the shop cannot fill your order, your money goes back.
                  </span>
                </span>
              </p>
            )}
            {payNow && !canPayOnline && (
              <Alert tone="warning" className="mt-3" plain>
                Online payment is not open yet.
              </Alert>
            )}
          </Block>

          <Block title="Save some money">
            {bill.promo && !bill.promo.ok && (
              <p role="alert" className="mb-3 font-semibold text-danger-700">
                {bill.promo.problem === 'promo_min_spend' && bill.promo.min_spend_kobo
                  ? `Code ${bill.promo.code} works from ${formatNaira(bill.promo.min_spend_kobo)}.`
                  : describeProblem({ code: bill.promo.problem ?? 'promo_unknown' })}
              </p>
            )}
            {bill.promo?.ok ? (
              <p className="flex items-center gap-3 rounded-2xl bg-cuke-100 px-4 py-2">
                <Icon name="ticket" size={22} className="shrink-0" />
                <span className="flex-1">
                  <b>{bill.promo.code}</b> takes off {formatNaira(bill.promo.amount_kobo)}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setCode('')
                    void change({ ...choices, promo: null })
                  }}
                >
                  Remove
                </Button>
              </p>
            ) : codeOpen || bill.promo ? (
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Input
                    label="Promo code"
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    maxLength={30}
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return
                      e.preventDefault()
                      if (code.trim()) void change({ ...choices, promo: code.trim() })
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-13"
                  disabled={!code.trim() || checking}
                  onClick={() => void change({ ...choices, promo: code.trim() })}
                >
                  Use it
                </Button>
              </div>
            ) : (
              <Button type="button" variant="secondary" onClick={() => setCodeOpen(true)}>
                <Icon name="ticket" size={20} /> I have a promo code
              </Button>
            )}
            {bill.credit_balance_kobo > 0 && (
              <label className="mt-3 flex min-h-12 cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  name="credit"
                  checked={choices.useCredit}
                  onChange={(e) => void change({ ...choices, useCredit: e.target.checked })}
                  className="size-5 accent-[var(--color-brand-700)]"
                />
                <span>
                  Use my Creed credit. You have <b>{formatNaira(bill.credit_balance_kobo)}</b>.
                </span>
              </label>
            )}
          </Block>

          {wantsDelivery && (
            <Block title="Anything the rider should know?">
              <Input
                label="Note for the rider (optional)"
                name="note"
                maxLength={120}
                placeholder="Call when you reach the gate"
              />
            </Block>
          )}

          {needsSignature && (
            <Block title="Your signature">
              <p className="-mt-2 mb-3 text-muted">
                Sign once with your finger, the way you normally do. When an order arrives you sign
                again, and we compare the two. That is how nobody else can take what you paid for.
              </p>
              <SignaturePad label="Sign here" hint="" onSignedChange={setSigned} />
            </Block>
          )}
        </form>
      </div>

      <aside aria-label="Your bill" className="lg:sticky lg:top-34">
        <Bill
          title="Your bill"
          lines={billLines(bill)}
          total={billTotals(bill)}
          className={checking ? 'opacity-60' : ''}
        />
        <div className="mt-4 space-y-3">
          {lost && (
            <Alert tone="warning">
              We could not work out the new price. Check your connection and choose again.
            </Alert>
          )}
          {state.error && !pending && (
            <Alert tone="danger">
              {state.problems && state.problems.length > 1 ? (
                <ul className="list-disc space-y-1 pl-4">
                  {state.problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              ) : (
                state.error
              )}
            </Alert>
          )}
          <p className="hidden text-sm text-muted lg:block">
            By ordering you accept our{' '}
            <Link href="/terms" className="underline">
              terms
            </Link>
            .
          </p>
        </div>
        <div className="buy-bar fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 lg:static lg:mt-4 lg:border-0 lg:p-0">
          <div className="mx-auto max-w-xl">
            {unsigned && !why && (
              <p className="mb-2 text-center text-sm font-semibold text-muted">
                Sign in the box to finish.
              </p>
            )}
            <Button
              type="submit"
              form="checkout"
              size="lg"
              disabled={pending || checking || Boolean(why) || unsigned}
              className="w-full"
            >
              {pending
                ? 'Placing your order…'
                : (why ??
                  (payNow && bill.door_items_kobo === 0
                    ? `Order and pay ${formatNaira(total)}`
                    : payNow
                      ? `Order and pay ${formatNaira(nowTotal)} now`
                      : `Place order, ${formatNaira(total)}`))}
            </Button>
          </div>
        </div>
      </aside>
    </div>
  )
}

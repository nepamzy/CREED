'use client'
import { useState } from 'react'
import { ActionForm } from '@/components/forms/action-form'
import { Quantity } from '@/components/shop/quantity'
import { Chip, ChoiceGroup } from '@/components/ui/choice'
import { Input } from '@/components/ui/fields'
import { formatNaira } from '@/lib/money'
import { sendMoneyBackAction } from '@/server/modules/orders-and-state-machine/staff-actions'

export type BackItem = { id: string; name: string; left: number; back_kobo: number }
type How = 'all' | 'items' | 'amount'

/** Sends money back to the customer: everything, some of the items, or an amount. The button always says how much. */
export function MoneyBack({
  orderId,
  caseId,
  leftKobo,
  items,
  shop,
  sent,
}: {
  orderId: string
  caseId?: string
  /** what is still with Creed or the shop */
  leftKobo: number
  items: BackItem[]
  shop: string
  /** how many refunds this order has; a new one gets a new key, so the same tap never pays twice */
  sent: number
}) {
  const [rand] = useState(() => crypto.randomUUID())
  const [how, setHow] = useState<How>('all')
  const [take, setTake] = useState<Record<string, number>>({})
  const [amount, setAmount] = useState('')
  const typed = Math.round(Number(amount.replace(/[₦,\s]/g, '')) * 100)
  const kobo =
    how === 'all'
      ? leftKobo
      : how === 'amount'
        ? Number.isFinite(typed)
          ? typed
          : 0
        : items.reduce((n, i) => n + (take[i.id] ?? 0) * i.back_kobo, 0)
  const some = items.filter((i) => i.left > 0)
  return (
    <ActionForm
      action={sendMoneyBackAction}
      submitLabel={kobo > 0 ? `Send ${formatNaira(kobo)} back` : 'Send money back'}
      pendingLabel="Sending…"
      announce
    >
      <input type="hidden" name="orderId" value={orderId} />
      {caseId && <input type="hidden" name="caseId" value={caseId} />}
      <input type="hidden" name="key" value={`${rand}-${sent}`} />
      <ChoiceGroup legend="How much?" field="items">
        <span className="flex flex-wrap gap-2">
          <Chip
            type="radio"
            name="how"
            value="all"
            checked={how === 'all'}
            onChange={() => setHow('all')}
          >
            Everything, {formatNaira(leftKobo)}
          </Chip>
          {some.length > 0 && (
            <Chip
              type="radio"
              name="how"
              value="items"
              checked={how === 'items'}
              onChange={() => setHow('items')}
            >
              Some items
            </Chip>
          )}
          <Chip
            type="radio"
            name="how"
            value="amount"
            checked={how === 'amount'}
            onChange={() => setHow('amount')}
          >
            Another amount
          </Chip>
        </span>
      </ChoiceGroup>
      {how === 'items' && (
        <ul className="divide-y divide-line rounded-[1.1rem] border border-line px-4">
          {some.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-3 py-3">
              <span className="min-w-0">
                <span className="block font-semibold">{i.name}</span>
                <span className="nums block text-sm text-muted">
                  {formatNaira(i.back_kobo)} each, {i.left} bought
                </span>
              </span>
              <input type="hidden" name={`take_${i.id}`} value={take[i.id] ?? 0} />
              <Quantity
                value={take[i.id] ?? 0}
                min={0}
                max={i.left}
                label={i.name}
                onChange={(n) => setTake((t) => ({ ...t, [i.id]: n }))}
              />
            </li>
          ))}
        </ul>
      )}
      {how === 'items' && (
        <p className="text-sm text-muted">The price of the delivery is not in it.</p>
      )}
      {how === 'amount' && (
        <Input
          label="Amount (₦)"
          hint={`At most ${formatNaira(leftKobo)}.`}
          name="amount"
          inputMode="decimal"
          required
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="max-w-52"
        />
      )}
      <ChoiceGroup legend="Who pays for it?">
        <span className="flex flex-wrap gap-2">
          <Chip type="radio" name="carriedBy" value="shop" defaultChecked>
            {shop}
          </Chip>
          <Chip type="radio" name="carriedBy" value="creed">
            Creed
          </Chip>
        </span>
      </ChoiceGroup>
      <Input
        label="Why?"
        hint="The customer reads this."
        name="reason"
        required
        minLength={5}
        maxLength={300}
        placeholder="One item was missing"
      />
      <p className="text-sm text-muted">
        It goes back to the card or bank account the customer paid with. You cannot take it back.
      </p>
    </ActionForm>
  )
}

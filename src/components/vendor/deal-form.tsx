'use client'
import { useState } from 'react'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { Chip, ChoiceGroup } from '@/components/ui/choice'
import { Input } from '@/components/ui/fields'
import { formatNaira } from '@/lib/money'
import { percentOff } from '@/lib/shop-text'
import type { ActionState } from '@/server/modules/shared/action-helpers'
import { nairaToKobo } from '@/server/modules/shared/money-input'
import { endDealAction, setDealAction } from '@/server/modules/vendors-and-catalogue/item-actions'

const DAYS: [number, string][] = [
  [1, 'Today only'],
  [3, '3 days'],
  [7, 'A week'],
  [14, '2 weeks'],
  [30, 'A month'],
]

/** A lower price for a few days. It gets a tag, a clock and a place on the deals page. */
export function DealForm({
  itemId,
  priceKobo,
  commissionBps,
  kinds,
  deal,
}: {
  itemId: string
  priceKobo: number
  commissionBps: number
  /** the price is the cheapest of several kinds */
  kinds?: boolean
  /** the deal that is on now, with its end written out */
  deal: { priceKobo: number; ends: string } | null
}) {
  const { state, pending, form } = useForm<ActionState>(setDealAction, {}, { clear: true })
  const stop = useForm<ActionState>(endDealAction, {})
  const [typed, setTyped] = useState('')
  const kobo = nairaToKobo(typed)
  const off = kobo && kobo < priceKobo ? percentOff(priceKobo, kobo) : 0
  const keeps = kobo ? kobo - Math.round((kobo * commissionBps) / 10_000) : 0
  if (deal)
    return (
      <form {...stop.form} className="space-y-3">
        <input type="hidden" name="productId" value={itemId} />
        <p className="flex flex-wrap items-baseline gap-x-3">
          <span className="display text-2xl font-extrabold">{formatNaira(deal.priceKobo)}</span>
          <s className="text-muted">{formatNaira(priceKobo)}</s>
          <span className="font-bold text-brand-700">
            {percentOff(priceKobo, deal.priceKobo)}% off
          </span>
        </p>
        <p className="text-muted">Runs until {deal.ends}.</p>
        <FormNote error={stop.state.error ?? state.error} message={state.message} />
        <Button type="submit" variant="secondary" size="sm" disabled={stop.pending}>
          {stop.pending ? 'Ending…' : 'End the deal now'}
        </Button>
      </form>
    )
  return (
    <form {...form} noValidate className="space-y-4">
      <input type="hidden" name="productId" value={itemId} />
      <Input
        label="Deal price (₦)"
        name="dealPrice"
        inputMode="decimal"
        autoComplete="off"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        placeholder={String(Math.floor((priceKobo * 0.85) / 5_000) * 50)}
        hint={
          off
            ? kinds
              ? `${off}% off. Every kind goes down by ${off}%.`
              : `${off}% off. You get ${formatNaira(keeps)} for each one.`
            : kinds
              ? `Your cheapest kind is ${formatNaira(priceKobo)}. Say what it costs on deal; the others go down by the same share.`
              : `The usual price is ${formatNaira(priceKobo)}. Take at least 5% off.`
        }
        error={state.field === 'dealPrice' ? state.error : undefined}
      />
      <ChoiceGroup
        legend="For how long?"
        field="days"
        error={state.field === 'days' ? state.error : undefined}
      >
        <div className="flex flex-wrap gap-2">
          {DAYS.map(([d, label]) => (
            <Chip key={d} type="radio" name="days" value={d} defaultChecked={d === 3}>
              {label}
            </Chip>
          ))}
        </div>
      </ChoiceGroup>
      <FormNote
        error={state.field ? undefined : state.error}
        message={stop.state.message ?? state.message}
      />
      <Button type="submit" disabled={pending}>
        {pending ? 'Starting…' : 'Start the deal'}
      </Button>
    </form>
  )
}

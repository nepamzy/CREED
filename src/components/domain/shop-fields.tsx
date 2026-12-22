'use client'
import { useState } from 'react'
import { AreaSelect } from '@/components/domain/area-select'
import { Chip, ChoiceCard, ChoiceGroup } from '@/components/ui/choice'
import { Input, Textarea } from '@/components/ui/fields'
import type { Area } from '@/server/modules/shop/types'
import {
  MAX_CATEGORIES,
  type ShopDetails,
} from '@/server/modules/vendors-and-catalogue/shop-details'

export type ShopCategory = { id: string; slug: string; name: string }
export const SHOP_FIELDS = [
  'businessName',
  'category',
  'otherCategory',
  'description',
  'areaId',
  'pickup',
  'deliveryBy',
]

/** Everything a shop tells us about itself. The same boxes stand on the sign-up page and on the application page. */
export function ShopFields({
  state,
  categories,
  areas,
  start,
}: {
  state: { field?: string; error?: string }
  categories: ShopCategory[]
  areas: Area[]
  /** What we already know, for someone who applies again. */
  start?: Partial<ShopDetails>
}) {
  // kept in the order they were tapped: the first one is the shop's main category
  const [chosen, setChosen] = useState<string[]>(() =>
    [start?.main, ...(start?.extras ?? [])].filter((id): id is string =>
      categories.some((c) => c.id === id),
    ),
  )
  const at = (field: string) => (state.field === field ? state.error : undefined)
  const other = categories.find((c) => c.slug === 'other')
  const toggle = (id: string) =>
    setChosen((all) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id]))
  return (
    <>
      <Input
        label="Name of your shop"
        name="businessName"
        autoComplete="organization"
        autoCapitalize="words"
        maxLength={80}
        required
        defaultValue={start?.businessName}
        error={at('businessName')}
      />
      <ChoiceGroup
        field="category"
        legend="What do you sell?"
        hint={`Tap everything that fits, up to ${MAX_CATEGORIES}. The first one you tap is your main one.`}
        error={at('category')}
      >
        <div className="flex flex-wrap gap-2">
          {categories.map((c) => (
            <Chip
              key={c.id}
              type="checkbox"
              checked={chosen.includes(c.id)}
              disabled={!chosen.includes(c.id) && chosen.length >= MAX_CATEGORIES}
              onChange={() => toggle(c.id)}
            >
              {c.name}
              {chosen[0] === c.id && chosen.length > 1 && (
                <span className="rounded-full bg-cuke-400 px-2 py-0.5 text-xs font-bold text-ink">
                  Main
                </span>
              )}
            </Chip>
          ))}
        </div>
        {chosen.map((id) => (
          <input key={id} type="hidden" name="category" value={id} />
        ))}
      </ChoiceGroup>
      {other && chosen.includes(other.id) && (
        <Input
          label="What else do you sell?"
          name="otherCategory"
          maxLength={60}
          required
          defaultValue={start?.other ?? undefined}
          error={at('otherCategory')}
        />
      )}
      <Textarea
        label="Tell customers about your shop"
        name="description"
        rows={3}
        maxLength={500}
        required
        defaultValue={start?.description}
        hint="One or two sentences. For example: Original Ankara and lace, sold by the yard or in bundles."
        error={at('description')}
      />
      <AreaSelect
        areas={areas}
        label="Area your shop is in"
        name="areaId"
        required
        defaultValue={start?.areaId ?? ''}
        error={at('areaId')}
      />
      <Input
        label="Address where orders are collected"
        name="pickup"
        autoComplete="street-address"
        maxLength={200}
        required
        defaultValue={start?.pickup}
        hint="Street, number and something a rider can see, like a bank or a filling station."
        error={at('pickup')}
      />
      <ChoiceGroup
        field="deliveryBy"
        legend="Who takes your orders to customers?"
        error={at('deliveryBy')}
      >
        <div className="space-y-2.5">
          <ChoiceCard
            name="deliveryBy"
            value="creed"
            title="Creed riders"
            defaultChecked={start?.deliveryBy === 'creed'}
          >
            A rider collects from your shop. The customer pays for the trip by distance.
          </ChoiceCard>
          <ChoiceCard
            name="deliveryBy"
            value="shop"
            title="My own riders"
            defaultChecked={start?.deliveryBy === 'shop'}
          >
            Your people deliver. You set the delivery fee and it is paid to you.
          </ChoiceCard>
        </div>
      </ChoiceGroup>
    </>
  )
}

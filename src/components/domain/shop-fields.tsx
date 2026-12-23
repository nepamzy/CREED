'use client'
import { AreaSelect } from '@/components/domain/area-select'
import { CategoryPicker, type ShopCategory } from '@/components/domain/category-picker'
import { ChoiceCard, ChoiceGroup } from '@/components/ui/choice'
import { Input, Textarea } from '@/components/ui/fields'
import type { Area } from '@/server/modules/shop/types'
import type { ShopDetails } from '@/server/modules/vendors-and-catalogue/shop-details'

export type { ShopCategory }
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
  const at = (field: string) => (state.field === field ? state.error : undefined)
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
      <CategoryPicker
        categories={categories}
        state={state}
        start={[start?.main, ...(start?.extras ?? [])]}
        startOther={start?.other}
      />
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

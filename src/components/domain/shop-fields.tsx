'use client'
import { useState } from 'react'
import { PremisesFields } from './premises-fields'
import { ShopHere, type Here } from './shop-here'
import { AreaSelect } from '@/components/domain/area-select'
import { CategoryPicker, type ShopCategory } from '@/components/domain/category-picker'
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
  'shopAddress',
  'shopNumber',
  'upfront',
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
  const [here, setHere] = useState<Here | null>(null)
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
      <ShopHere areas={areas} onFound={setHere} />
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
      {here && <input type="hidden" name="located" value="1" />}
      <PremisesFields state={state} start={start?.premises} found={here} />
      <p className="rounded-2xl bg-warning-50 px-4 py-3 text-warning-700">
        <strong>
          Payments reach your bank account the next working day. Nothing comes in on weekends.
        </strong>{' '}
        This is to make sure the customer gets what they ordered. It is a safe policy that protects
        both the seller and the buyer.
      </p>
      <p className="rounded-2xl bg-cuke-100 px-4 py-3">
        <strong>You deliver your own orders.</strong> Use your own rider, or take them to the
        customer yourself. You set the delivery fee.
      </p>
    </>
  )
}

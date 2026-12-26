'use client'
import { useState } from 'react'
import { Checkbox, Input } from '@/components/ui/fields'
import type { Premises } from '@/lib/upfront'

/** A shop with a door one can walk to may ask for money before delivery, after Creed has been there. */
export function PremisesFields({
  state,
  start,
}: {
  state: { field?: string; error?: string }
  start?: Premises | null
}) {
  const [has, setHas] = useState(Boolean(start))
  const at = (field: string) => (state.field === field ? state.error : undefined)
  return (
    <div className="space-y-5">
      <Checkbox
        name="hasShop"
        defaultChecked={Boolean(start)}
        onChange={(e) => setHas(e.currentTarget.checked)}
        label="I have a physical shop in Kaduna and want customers to be able to pay before delivery"
      />
      {has && (
        <>
          <Input
            label="Full address of your shop"
            name="shopAddress"
            maxLength={200}
            defaultValue={start?.address}
            error={at('shopAddress')}
          />
          <Input
            label="Shop number"
            name="shopNumber"
            maxLength={40}
            defaultValue={start?.number}
            error={at('shopNumber')}
          />
          <Input
            label="Least you need before delivery, in percent"
            name="upfront"
            inputMode="numeric"
            maxLength={4}
            defaultValue={start?.percent}
            placeholder="70"
            hint="From 10 to 100. Put 100 if it must all be paid first. It is for your things, not the delivery fee."
            error={at('upfront')}
          />
          <p className="rounded-2xl bg-cuke-100 px-4 py-3">
            Somebody from Creed will visit your shop. Paying before delivery starts only after we
            have seen it. Until then every order is paid on delivery.
          </p>
        </>
      )}
    </div>
  )
}

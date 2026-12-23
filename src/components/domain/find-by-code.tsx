'use client'
import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/fields'
import {
  findPickupByCodeAction,
  type PickupLookup,
} from '@/server/modules/orders-and-state-machine/actions'

/** Finds the waiting order that belongs to a customer's code. Finding an order never completes it. */
export function FindByCode() {
  const [code, setCode] = useState('')
  const [result, setResult] = useState<PickupLookup | null>(null)
  const [pending, start] = useTransition()
  return (
    <form
      className="mb-5 rounded-[1.35rem] border border-line bg-card p-4 sm:p-5"
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => setResult(await findPickupByCodeAction(code)))
      }}
    >
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Input
            label="Find an order by the customer’s code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
          />
        </div>
        <Button type="submit" variant="secondary" disabled={pending || code.trim().length < 4}>
          {pending ? 'Looking…' : 'Find'}
        </Button>
      </div>
      <div role="status">
        {result &&
          (result.found ? (
            <p className="mt-3">
              <a
                className="font-bold text-brand-700 underline"
                href={`/vendor/handover?order=${result.orderId}#order-${result.orderId}`}
              >
                {result.orderNumber}
              </a>
              : {result.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}
            </p>
          ) : (
            <p className="mt-3 font-semibold text-danger-700">{result.message}</p>
          ))}
      </div>
    </form>
  )
}

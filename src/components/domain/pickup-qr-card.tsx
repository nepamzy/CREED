'use client'
import { useActionState } from 'react'
import { QrImage } from '@/components/domain/qr-image'
import { FormNote } from '@/components/forms/form-note'
import { Button } from '@/components/ui/button'
import { showPickupQrAction, type PickupTokenState } from '@/server/modules/riders/actions'

/** The shop shows this to the rider who collects: a picture to scan and a short code, good for 15 minutes and for one use. */
export function PickupQrCard({ orderId }: { orderId: string }) {
  const [state, action, pending] = useActionState<PickupTokenState, FormData>(
    showPickupQrAction,
    {},
  )
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="orderId" value={orderId} />
      <FormNote error={state.error} />
      {state.token && (
        <div role="status" className="rounded-[1.35rem] bg-brand-50 p-4 text-center">
          <p className="mb-2 font-bold">The rider scans this with their phone</p>
          <QrImage value={`creed-pickup:${state.token}`} label="Code for the rider to scan" />
          <p className="mt-3">
            or types{' '}
            <strong
              className="display nums text-2xl tracking-widest"
              data-testid="pickup-code"
              aria-label={`Handover code ${state.token.split('').join(' ')}`}
            >
              {state.token}
            </strong>
          </p>
          <p className="mt-1 text-sm text-muted">It works once, for 15 minutes.</p>
        </div>
      )}
      <Button type="submit" variant={state.token ? 'secondary' : 'fresh'} disabled={pending}>
        {pending ? 'One moment…' : state.token ? 'Show a new code' : 'Show the code'}
      </Button>
    </form>
  )
}

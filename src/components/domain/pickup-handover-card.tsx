'use client'
import { useCallback, useRef, useState, useTransition } from 'react'
import { flushSync } from 'react-dom'
import { HandoverChoice } from '@/components/domain/handover-choice'
import { HandoverForm } from '@/components/domain/handover-form'
import { PICKUP_ORDER_QR_PREFIX, QrScanButton } from '@/components/domain/qr-scan-button'
import { ActionForm } from '@/components/forms/action-form'
import { FormNote } from '@/components/forms/form-note'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/fields'
import { lagosTime } from '@/lib/time'
import {
  completePickupByCodeAction,
  vendorOpenPickupQrAction,
  type ShopPickupQr,
} from '@/server/modules/orders-and-state-machine/qr-actions'

/** A customer collects their own order: they sign on the shop's phone, or one phone scans the other. */
export function PickupHandoverCard({ orderId }: { orderId: string }) {
  const [qr, setQr] = useState<ShopPickupQr | null>(null)
  const [code, setCode] = useState('')
  const [pending, start] = useTransition()
  const scanBox = useRef<HTMLDivElement>(null)
  const onScanned = useCallback(
    (payload: string) => {
      const [scannedOrder = '', c = ''] = payload.split('.')
      if (scannedOrder !== orderId.toLowerCase()) return
      setTimeout(() => {
        flushSync(() => setCode(c))
        scanBox.current?.querySelector('form')?.requestSubmit()
      }, 0)
    },
    [orderId],
  )
  return (
    <HandoverChoice sign={<HandoverForm orderId={orderId} />}>
      <div ref={scanBox} className="space-y-3" data-testid="pickup-scan-customer">
        <QrScanButton
          onCode={onScanned}
          prefix={PICKUP_ORDER_QR_PREFIX}
          label="Scan the customer’s code"
        />
        <ActionForm
          announce
          action={completePickupByCodeAction}
          submitLabel="Hand it over"
          pendingLabel="Checking…"
          variant="fresh"
        >
          <input type="hidden" name="orderId" value={orderId} />
          <Input
            label="Or type their code"
            name="code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            required
          />
        </ActionForm>
      </div>
      <div className="mt-5 space-y-3 border-t border-line pt-4">
        <p className="font-bold">Or let the customer scan you</p>
        {qr && !qr.ok && <FormNote error={qr.error} />}
        {qr?.ok && (
          <div role="status" className="rounded-[1.35rem] bg-brand-50 p-4 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element -- a code made on the server */}
            <img
              src={qr.qr}
              alt="Code for the customer to scan"
              width={240}
              height={240}
              className="mx-auto rounded-xl bg-white p-1"
            />
            <p className="mt-2 text-sm text-muted">
              Works once, until {lagosTime(qr.expiresAt)}. The customer has to be signed in.
            </p>
          </div>
        )}
        <Button
          type="button"
          variant="secondary"
          disabled={pending}
          onClick={() => start(async () => setQr(await vendorOpenPickupQrAction(orderId)))}
        >
          {pending ? 'One moment…' : qr?.ok ? 'Show a new code' : 'Show my code'}
        </Button>
      </div>
    </HandoverChoice>
  )
}

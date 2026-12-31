'use client'
import { useState, useTransition } from 'react'
import { CustomerScanButton } from '@/components/domain/customer-scan-button'
import { QrImage } from '@/components/domain/qr-image'
import { DELIVERY_QR_PREFIX } from '@/components/domain/qr-scan-button'
import { Button } from '@/components/ui/button'
import { lagosTime } from '@/lib/time'
import {
  customerOpenDeliveryQrAction,
  type CustomerQr,
} from '@/server/modules/orders-and-state-machine/qr-actions'

/** The customer shows this to the rider who has arrived. The rider scans it (or types the code) and the delivery is confirmed. */
export function CustomerDeliveryQr({ orderId }: { orderId: string }) {
  const [qr, setQr] = useState<CustomerQr | null>(null)
  const [pending, start] = useTransition()
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        <CustomerScanButton label="Scan the rider’s code" />
        <Button
          type="button"
          variant="secondary"
          disabled={pending}
          onClick={() => start(async () => setQr(await customerOpenDeliveryQrAction(orderId)))}
        >
          {pending ? 'Making your code…' : qr?.ok ? 'Make a new code' : 'Show my code'}
        </Button>
      </div>
      {qr && !qr.ok && (
        <p role="alert" className="font-semibold text-danger-700">
          {qr.error}
        </p>
      )}
      {qr?.ok && (
        <div role="status" className="rounded-[1.35rem] bg-brand-50 p-5 text-center">
          <p className="mb-3 font-bold">Hold this in front of the rider’s phone</p>
          <QrImage
            value={`${DELIVERY_QR_PREFIX}${orderId}.${qr.token}`}
            label="Your code, for the rider to scan"
          />
          <p className="mt-3">
            Or the rider types{' '}
            <strong
              className="display block break-all text-2xl tracking-widest"
              data-testid="delivery-code"
            >
              {qr.token}
            </strong>
          </p>
          <p className="mt-1 text-sm text-muted">
            It works once, until {lagosTime(qr.expiresAt)}. Show it only when you have your order:
            the scan ends the delivery.
          </p>
        </div>
      )}
    </div>
  )
}

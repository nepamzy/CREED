'use client'
import { useCallback, useEffect, useRef, useState, useTransition } from 'react'
import { flushSync } from 'react-dom'
import { HandoverChoice } from '@/components/domain/handover-choice'
import { DELIVERY_QR_PREFIX, QrScanButton } from '@/components/domain/qr-scan-button'
import { SignaturePad } from '@/components/domain/signature-pad'
import { ActionForm } from '@/components/forms/action-form'
import { FormNote } from '@/components/forms/form-note'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/fields'
import { lagosTime } from '@/lib/time'
import { useCameLater } from '@/lib/use-came-later'
import {
  riderCompleteDeliveryAction,
  riderOpenQrAction,
  riderScanDeliveryAction,
  type QrOpen,
} from '@/server/modules/riders/handoff-actions'

/** At the door, on the rider's phone: the customer signs and then the rider, or one phone scans the other. */
export function Handoff({ orderId, receiver }: { orderId: string; receiver: string | null }) {
  const [signed, setSigned] = useState(false)
  const [qr, setQr] = useState<QrOpen | null>(null)
  const [token, setToken] = useState('')
  const [other, setOther] = useState(false)
  const [pending, start] = useTransition()
  const box = useRef<HTMLElement>(null)
  const scanBox = useRef<HTMLDivElement>(null)
  // the rider has just tapped "I am there": bring this into view so there is nothing to look for
  const cameLater = useCameLater()
  useEffect(() => {
    if (cameLater) box.current?.scrollIntoView({ block: 'start', behavior: 'auto' })
  }, [cameLater])
  const onScanned = useCallback(
    (payload: string) => {
      const [scannedOrder = '', code = ''] = payload.split('.')
      setOther(scannedOrder !== orderId.toLowerCase())
      if (scannedOrder !== orderId.toLowerCase()) return
      setTimeout(() => {
        flushSync(() => setToken(code))
        scanBox.current?.querySelector('form')?.requestSubmit()
      }, 0)
    },
    [orderId],
  )
  return (
    <section
      ref={box}
      aria-label="Hand it over"
      className="scroll-mt-20 rounded-[1.35rem] border-2 border-brand-700 p-4"
    >
      <HandoverChoice
        sign={
          <ActionForm
            announce
            action={riderCompleteDeliveryAction}
            submitLabel="Handed over"
            pendingLabel="Checking the signature…"
            variant="fresh"
            size="lg"
          >
            <input type="hidden" name="orderId" value={orderId} />
            <Input
              label="Who takes it?"
              name="recipient"
              required
              autoComplete="off"
              defaultValue={receiver ?? undefined}
            />
            <SignaturePad
              name="customer_signature"
              label="The customer signs here, with a finger"
              hint="It has to look like the signature they saved. If it is not accepted, scan a code."
              onSignedChange={setSigned}
            />
            {signed && (
              <SignaturePad
                name="rider_signature"
                label="Now you sign"
                hint="Take your phone back first."
              />
            )}
          </ActionForm>
        }
      >
        <div ref={scanBox} className="space-y-3" data-testid="delivery-scan">
          <p>The customer opens the order and taps “Show my code”.</p>
          <QrScanButton
            onCode={onScanned}
            prefix={DELIVERY_QR_PREFIX}
            label="Scan the customer’s code"
          />
          {other && (
            <FormNote error="This code belongs to another order. Ask the customer to open the right one." />
          )}
          <ActionForm
            announce
            action={riderScanDeliveryAction}
            submitLabel="Handed over"
            pendingLabel="Checking…"
            variant="secondary"
          >
            <input type="hidden" name="orderId" value={orderId} />
            <Input
              label="Or type their code"
              name="token"
              value={token}
              onChange={(e) => setToken(e.target.value)}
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
                data-confirm-url={qr.url}
                width={240}
                height={240}
                className="mx-auto rounded-xl bg-white p-1"
              />
              <p className="mt-2 text-sm text-muted">
                Works once, until {lagosTime(qr.expiresAt)}. The customer has to be signed in. This
                page goes on by itself when they have confirmed.
              </p>
            </div>
          )}
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => start(async () => setQr(await riderOpenQrAction(orderId)))}
          >
            {pending ? 'One moment…' : qr?.ok ? 'Show a new code' : 'Show my code'}
          </Button>
        </div>
      </HandoverChoice>
    </section>
  )
}

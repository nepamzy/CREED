'use client'
import { useCallback, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { QrScanButton } from '@/components/domain/qr-scan-button'
import { ActionForm } from '@/components/forms/action-form'
import { Input } from '@/components/ui/fields'
import { confirmPickupScanAction } from '@/server/modules/riders/actions'

/** At the shop: scan its code with this phone, or type it. Signing happens on the shop's phone and needs nothing here. */
export function Collect() {
  const [token, setToken] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const onCode = useCallback((code: string) => {
    setTimeout(() => {
      flushSync(() => setToken(code))
      box.current?.querySelector('form')?.requestSubmit()
    }, 0)
  }, [])
  return (
    <div ref={box} className="space-y-4" data-testid="pickup-scan">
      <div>
        <h4 className="font-bold">When you are at the shop</h4>
        <p className="text-muted">Sign on the shop’s phone, or scan the code it shows you.</p>
      </div>
      <QrScanButton onCode={onCode} label="Scan the shop’s code" />
      <details>
        <summary className="touch-target inline-flex cursor-pointer items-center font-semibold text-brand-700">
          Type the code instead
        </summary>
        <div className="pt-2">
          <ActionForm
            announce
            action={confirmPickupScanAction}
            submitLabel="I have the parcel"
            pendingLabel="Checking…"
            variant="secondary"
          >
            <Input
              label="Code on the shop’s phone"
              name="token"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
              required
            />
          </ActionForm>
        </div>
      </details>
    </div>
  )
}

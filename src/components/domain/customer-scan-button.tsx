'use client'
import { useRouter } from 'next/navigation'
import { useCallback } from 'react'
import { QrScanButton } from '@/components/domain/qr-scan-button'

/**
 * The confirm-link path inside a hand-over QR code: `/confirm/<order>.<code>` (delivery) or `/confirm/pickup/<order>.<code>`.
 * Only the path is used, on the site the customer is on, so the code of one address of Creed also works on another one.
 */
export const confirmPathFromQr = (text: string): string | null => {
  try {
    const { protocol, pathname } = new URL(text.trim())
    return /^https?:$/.test(protocol) &&
      /^\/confirm\/(pickup\/)?[0-9a-f-]{36}\.[A-Za-z0-9]{4,24}$/i.test(pathname)
      ? pathname
      : null
  } catch {
    return null
  }
}

/**
 * The customer scans the rider's (delivery) or the shop's (pickup) QR code inside the app. It opens the confirm page, where the
 * customer ticks the box to finish.
 */
export function CustomerScanButton({ label }: { label: string }) {
  const router = useRouter()
  const onCode = useCallback((path: string) => router.push(path), [router])
  return <QrScanButton onCode={onCode} parse={confirmPathFromQr} label={label} />
}

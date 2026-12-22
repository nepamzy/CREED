import type { Metadata } from 'next'
import { ConfirmReceived } from '@/components/shop/confirm-received'

export const metadata: Metadata = { title: 'Confirm your delivery' }

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  return <ConfirmReceived code={(await params).code} by="rider" />
}

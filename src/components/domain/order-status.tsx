import { Badge, type Tone } from '@/components/ui/badge'

export type OrderState = { code: string; label: string; tone: Tone }

/** The short name of every order status. The database decides the status; people only ever see these words. */
export const ORDER_STATES: OrderState[] = [
  { code: 'PENDING_PAYMENT', label: 'Waiting for payment', tone: 'warning' },
  { code: 'PAID', label: 'Paid', tone: 'info' },
  { code: 'VENDOR_REVIEW', label: 'With the shop', tone: 'info' },
  { code: 'ACCEPTED', label: 'Accepted', tone: 'info' },
  { code: 'PREPARING', label: 'Being packed', tone: 'info' },
  { code: 'READY', label: 'Packed', tone: 'info' },
  { code: 'AWAITING_RIDER', label: 'Finding a rider', tone: 'warning' },
  { code: 'RIDER_ASSIGNED', label: 'Rider going to the shop', tone: 'info' },
  { code: 'PICKED_UP_BY_RIDER', label: 'With the rider', tone: 'brand' },
  { code: 'EN_ROUTE', label: 'On its way', tone: 'brand' },
  { code: 'ARRIVAL_DETECTED', label: 'Rider is there', tone: 'brand' },
  { code: 'AWAITING_RECIPIENT_PROOF', label: 'Waiting for a signature', tone: 'warning' },
  { code: 'DELIVERED', label: 'Delivered', tone: 'success' },
  { code: 'PICKUP_AWAITING_HANDOVER', label: 'Ready to collect', tone: 'warning' },
  { code: 'COMPLETED', label: 'Signed for', tone: 'success' },
  { code: 'CANCELLED', label: 'Cancelled', tone: 'neutral' },
  { code: 'REFUND_PENDING', label: 'Refund on its way', tone: 'neutral' },
  { code: 'PARTIALLY_REFUNDED', label: 'Signed for', tone: 'success' },
  { code: 'REFUNDED', label: 'Refunded', tone: 'neutral' },
  { code: 'DISPUTED', label: 'Being looked into', tone: 'danger' },
  { code: 'RETURN_REQUESTED', label: 'Return asked for', tone: 'warning' },
  { code: 'RETURN_IN_PROGRESS', label: 'Going back to the shop', tone: 'info' },
  { code: 'RETURNED_TO_VENDOR', label: 'Back at the shop', tone: 'neutral' },
]

export function OrderStatusPill({ code, atDoor }: { code: string; atDoor?: boolean }) {
  const s = ORDER_STATES.find((x) => x.code === code)
  if (!s) return <Badge>Unknown</Badge>
  // an order that is paid when it is received has not been paid yet: do not call it "Paid"
  if (atDoor && code === 'PAID') return <Badge tone="info">New, pays at the door</Badge>
  return <Badge tone={s.tone}>{s.label}</Badge>
}

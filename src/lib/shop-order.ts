import type { Tone } from '@/components/ui/badge'

/** Where an order stands, said to the shop that packs it. Pure, so it can be tested. */
export type ShopOrderFacts = {
  status: string
  fulfilment: 'pickup' | 'delivery'
  delivery_by: 'creed' | 'shop'
  rider: { name: string } | null
}
export type ShopStage = {
  /** The heading it stands under on the orders page. */
  group: 'new' | 'pack' | 'ready' | 'road' | 'look' | 'done'
  title: string
  tone: Tone
}

export const SHOP_GROUPS: { id: ShopStage['group']; title: string }[] = [
  { id: 'new', title: 'New' },
  { id: 'pack', title: 'Get ready' },
  { id: 'ready', title: 'Packed and waiting' },
  { id: 'road', title: 'On the way' },
  { id: 'look', title: 'Being looked at' },
]

export function shopStage(o: ShopOrderFacts): ShopStage {
  const rider = o.rider?.name.split(' ')[0] ?? 'the rider'
  switch (o.status) {
    case 'PAID':
    case 'VENDOR_REVIEW':
      return { group: 'new', title: 'New order', tone: 'brand' }
    case 'ACCEPTED':
    case 'PREPARING':
      return { group: 'pack', title: 'Get it ready', tone: 'warning' }
    case 'READY':
    case 'AWAITING_RIDER':
      return o.fulfilment === 'pickup'
        ? { group: 'ready', title: 'The customer collects it', tone: 'success' }
        : {
            group: 'ready',
            title: o.delivery_by === 'creed' ? 'Finding a rider' : 'Ready to go out',
            tone: 'success',
          }
    case 'PICKUP_AWAITING_HANDOVER':
      return o.fulfilment === 'delivery'
        ? { group: 'road', title: 'You are taking it to them', tone: 'info' }
        : { group: 'ready', title: 'The customer collects it', tone: 'success' }
    case 'RIDER_ASSIGNED':
      return { group: 'ready', title: `${upper(rider)} is coming for it`, tone: 'success' }
    case 'PICKED_UP_BY_RIDER':
    case 'EN_ROUTE':
      return { group: 'road', title: `On its way with ${rider}`, tone: 'info' }
    case 'ARRIVAL_DETECTED':
    case 'AWAITING_RECIPIENT_PROOF':
      return { group: 'road', title: 'At the customer’s door', tone: 'info' }
    case 'DELIVERED':
      return { group: 'road', title: 'Delivered, waiting for the signature', tone: 'info' }
    case 'DISPUTED':
      return { group: 'look', title: 'The customer reported a problem', tone: 'danger' }
    case 'RETURN_REQUESTED':
      return { group: 'look', title: 'The customer wants to return it', tone: 'danger' }
    case 'RETURN_IN_PROGRESS':
      return { group: 'look', title: 'Coming back to you', tone: 'warning' }
    case 'COMPLETED':
      return { group: 'done', title: 'Signed and finished', tone: 'success' }
    case 'RETURNED_TO_VENDOR':
      return { group: 'done', title: 'Returned to you', tone: 'neutral' }
    case 'REFUND_PENDING':
      return { group: 'done', title: 'Cancelled, money going back', tone: 'neutral' }
    case 'REFUNDED':
      return { group: 'done', title: 'Cancelled, money returned', tone: 'neutral' }
    case 'PARTIALLY_REFUNDED':
      return { group: 'done', title: 'Part of the money returned', tone: 'neutral' }
    default:
      return { group: 'done', title: 'Cancelled', tone: 'neutral' }
  }
}
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** The names used on the pages of the people who run Creed. */
export const ROLE_WORDS: Record<string, string> = {
  customer: 'Customer',
  vendor_owner: 'Shop owner',
  vendor_staff: 'Works in a shop',
  rider: 'Rider',
  support_agent: 'Support',
  finance_admin: 'Money',
  platform_admin: 'Administrator',
}
export const STAFF_ROLES: { role: string; name: string; can: string }[] = [
  {
    role: 'support_agent',
    name: 'Support',
    can: 'Sees orders, shops and riders. Answers reports, returns, reviews and messages, and stops an order that is stuck.',
  },
  {
    role: 'finance_admin',
    name: 'Money',
    can: 'Sees sales and payments. Pays shops and riders, and sends money back to customers.',
  },
  {
    role: 'platform_admin',
    name: 'Administrator',
    can: 'Everything: approves shops and riders, changes settings, areas and offers, and gives roles.',
  },
]

export const VEHICLE_WORDS: Record<string, string> = {
  motorcycle: 'Motorcycle',
  bicycle: 'Bicycle',
  tricycle: 'Keke',
  car: 'Car',
  van: 'Van',
  on_foot: 'On foot',
}

export const ISSUE_WORDS: Record<string, string> = {
  vendor_not_ready: 'The shop is not ready',
  recipient_unavailable: 'Nobody is there to receive it',
  blocked_route: 'The road is blocked',
  safety_security_restriction: 'It is not safe',
  gps_issue: 'The phone cannot find the place',
  ops_flag: 'Flagged by Creed',
}

/** Why a rider no longer has a delivery. */
export function releaseWords(why: string | null): string {
  if (!why) return 'Given back'
  if (why.startsWith('rider_too_far')) return 'Given back: too far'
  if (why.startsWith('rider_vehicle')) return 'Given back: vehicle problem'
  if (why.startsWith('rider_shop')) return 'Given back: the shop was not ready'
  if (why.startsWith('rider_suspended')) return 'The rider was stopped'
  if (why.startsWith('rider_')) return 'Given back by the rider'
  if (why.startsWith('ops'))
    return `Taken back by Creed${why.replace(/^ops( exception)?:?\s*/, ': ').replace(/^: $/, '')}`
  return 'Taken back'
}

const ACTIONS: [RegExp, string][] = [
  [/^vendor_application\.approved/, 'Approved a shop'],
  [/^vendor_application\.rejected/, 'Declined a shop'],
  [/^rider_application\.approved/, 'Approved a rider'],
  [/^rider_application\.rejected/, 'Declined a rider'],
  [/^vendor\.status_changed/, 'Stopped or reopened a shop'],
  [/^rider\.status_changed/, 'Stopped or reinstated a rider'],
  [/^vendor\.commission_set/, 'Changed a shop’s commission'],
  [/^vendor\.bank_unlocked/, 'Cleared a shop’s bank account'],
  [/^vendor\.bank_/, 'Shop bank account'],
  [/^vendor\.paid/, 'Paid a shop'],
  [/^rider\.paid/, 'Paid a rider'],
  [/^rider\.pay_adjusted/, 'Corrected a rider’s pay'],
  [/^rider\.pool_changed/, 'Changed who a rider works for'],
  [/^rider\.details_changed/, 'A rider changed their details'],
  [/^credit\.given/, 'Gave store credit'],
  [/^refund\.sent/, 'Sent money back'],
  [/^refund\.auto_started/, 'Money sent back by itself'],
  [/^refund\./, 'Money back'],
  [/^order\.cancelled_by_staff/, 'Stopped an order'],
  [/^order\.finished_by_staff/, 'Finished an order without a signature'],
  [/^order\.viewed_by_staff/, 'Looked at an order'],
  [/^order\.accept/, 'Shop accepted an order'],
  [/^order\.reject/, 'Shop declined an order'],
  [/^order\./, 'Order'],
  [/^admin\.user_viewed/, 'Looked at an account'],
  [/^role\.granted/, 'Gave a role'],
  [/^role\.revoked/, 'Took a role away'],
  [/^setting/, 'Changed a setting'],
  [/^area/, 'Changed an area'],
  [/^delivery_point/, 'Changed a pickup spot'],
  [/^category/, 'Changed a category'],
  [/^case\.decided/, 'Decided a report'],
  [/^case\.bundle_viewed/, 'Looked at a report'],
  [/^case\./, 'Report'],
  [/^delivery\.completed/, 'Delivery finished'],
  [/^delivery\./, 'Delivery'],
  [/^payment\./, 'Payment'],
  [/^promo/, 'Promo code'],
]
/** What happened, in words; the raw name when it is new. */
export const actionWords = (action: string) =>
  ACTIONS.find(([re]) => re.test(action))?.[1] ??
  action.replace(/[._]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase())

export const SIGN_UP_SOURCES: Record<string, string> = {
  direct: 'Typed the address or used a saved link',
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  x: 'X',
  google: 'Google',
  search: 'A search engine',
  other: 'Another website',
}

const STEPS: Record<string, string> = {
  PENDING_PAYMENT: 'Ordered',
  PAID: 'Paid',
  VENDOR_REVIEW: 'The shop is looking at it',
  ACCEPTED: 'The shop accepted it',
  PREPARING: 'The shop is packing it',
  READY: 'Packed',
  AWAITING_RIDER: 'Waiting for a rider',
  RIDER_ASSIGNED: 'A rider took it',
  PICKED_UP_BY_RIDER: 'The rider collected it',
  EN_ROUTE: 'On the way',
  ARRIVAL_DETECTED: 'The rider arrived',
  AWAITING_RECIPIENT_PROOF: 'Handing it over',
  DELIVERED: 'Handed over',
  PICKUP_AWAITING_HANDOVER: 'Ready to collect',
  COMPLETED: 'Finished',
  CANCELLED: 'Stopped',
  REFUND_PENDING: 'Money is going back',
  PARTIALLY_REFUNDED: 'Part of the money went back',
  REFUNDED: 'All of the money went back',
  DISPUTED: 'A person has to look at it',
  RETURN_REQUESTED: 'The customer wants to return it',
  RETURN_IN_PROGRESS: 'It goes back to the shop',
  RETURNED_TO_VENDOR: 'The shop has it back',
}
/** One line of the history of an order, with the reason that was given, if any. */
export function stepWords(to: string, reason: string | null): { title: string; note?: string } {
  const why = reason ?? ''
  const after = (start: string) => why.slice(start.length).trim() || undefined
  if (why.startsWith('vendor_rejected:'))
    return { title: 'The shop declined it', note: after('vendor_rejected:') }
  if (why.startsWith('staff_cancelled:'))
    return { title: 'Creed stopped it', note: after('staff_cancelled:') }
  if (why.startsWith('staff_confirmed:'))
    return { title: 'Creed finished it without a signature', note: after('staff_confirmed:') }
  if (why.startsWith('rider_released:'))
    return { title: 'Back to the riders', note: releaseWords(after('rider_released:') ?? null) }
  if (why.startsWith('ops_') || why.startsWith('ops:'))
    return { title: STEPS[to] ?? to, note: 'Creed stepped in' }
  if (why === 'pay_on_delivery') return { title: 'Sent to the shop, to be paid at the door' }
  if (why === 'customer_cancelled') return { title: 'The customer stopped it' }
  if (why.startsWith('auto_')) return { title: STEPS[to] ?? to, note: 'By itself' }
  if (to === 'CANCELLED' && /expire|unpaid/.test(why)) return { title: 'It was not paid in time' }
  return { title: STEPS[to] ?? to }
}

/** Where a refund is. */
export const REFUND_WORDS: Record<string, string> = {
  requested: 'Starting',
  under_review: 'Starting',
  approved: 'Starting',
  processing: 'On its way',
  succeeded: 'Went back',
  failed: 'Did not go through',
  rejected: 'Not sent',
  reconciliation_required: 'Paystack did not answer',
}
export const refundTone = (s: string): 'success' | 'danger' | 'warning' | 'info' | 'neutral' =>
  s === 'succeeded'
    ? 'success'
    : s === 'failed'
      ? 'danger'
      : s === 'reconciliation_required'
        ? 'warning'
        : s === 'rejected'
          ? 'neutral'
          : 'info'

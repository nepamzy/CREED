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

export const ACTIONS: Record<string, string> = {
  'auth.others_signed_out': 'Signed out everywhere else',
  'delivery_point.imported': 'Added places from a list',
  'guard.account_locked': 'The guard locked an account',
  'guard.block_lifted': 'Lifted a block of an internet address',
  'guard.hold_lifted': 'Set held money free',
  'guard.incident_handled': 'Settled a warning of the guard',
  'guard.money_held': 'Held money back',
  'shop_code.chosen': 'Chose a code for bringing shops',
  'order.money_held': 'Held the payment for an order',
  'order.money_freed': 'Freed the payment for an order',
  'guard.place_blocked': 'The guard blocked an internet address',
  'guard.rules_accepted': 'Said that a change of the rules was ours',
  'guard.started_again': 'Let an emergency brake go',
  'guard.stopped': 'Pulled an emergency brake',
  'notification.requeue_refused': 'A message could not be sent again',
  'notification.requeued': 'Sent a message again',
  'account.created': 'Opened an account',
  'auth.login_failed': 'Wrong password at sign-in',
  'auth.login_rate_limited': 'Too many tries to sign in',
  'auth.password_reset_done': 'Chose a new password',
  'auth.password_reset_requested': 'Asked for a new password',
  'mfa.enrolled': 'Set up an authenticator app',
  'mfa.factor_removed': 'Removed an authenticator app',
  'mfa.rate_limited': 'Too many wrong codes at sign-in',
  'mfa.verify_failed': 'Wrong code at sign-in',
  'payment.paid': 'Paid an order',
  'payment.failed': 'A payment did not work',
  'payment.mismatch': 'A payment did not match the order',
  'product.created': 'Shop added an item',
  'product.updated': 'Shop changed an item',
  'product.hidden_by_admin': 'Hid an item',
  'product.shown_by_admin': 'Showed an item again',
  'refund.approved': 'Approved a refund',
  'refund.rejected': 'Declined a refund',
  'return.approved': 'Allowed a return',
  'return.rejected': 'Said no to a return',
  'review.report_dismissed': 'Left a reported review',
  'user.suspended': 'Closed an account',
  'user.reinstated': 'Opened an account again',
  'account.erased': 'Erased an account',
  'account.erasure_refused': 'An account could not be erased',
  'admin.user_viewed': 'Looked at an account',
  'area.imported': 'Added a list of areas',
  'area.saved': 'Saved an area',
  'assignment.released_by_ops': 'Took a delivery back from a rider',
  'boost.bought': 'Shop paid for a sponsored place',
  'boost.stopped': 'Ended a sponsored place',
  'case.bundle_viewed': 'Looked at a report',
  'case.closed': 'Closed a report',
  'case.decided': 'Decided a report',
  'case.opened': 'Customer sent a report',
  'category.saved': 'Saved a category',
  'contact.status_changed': 'Handled a message',
  'credit.given': 'Gave store credit',
  'data_request.completed': 'Answered a question about data',
  'data_request.declined': 'Declined a question about data',
  'data_request.in_progress': 'Started on a question about data',
  'data_request.submitted': 'Someone asked about their data',
  'delivery.arrival_detected': 'Rider reached the address',
  'delivery.arrival_tapped': 'Rider said they arrived',
  'delivery.completed': 'Delivery signed for',
  'delivery.exception_handled': 'Solved a delivery problem',
  'delivery_point.geo_set': 'Put a pickup spot on the map',
  'delivery_point.saved': 'Saved a pickup spot',
  'delivery_proof.viewed_by_staff': 'Looked at a signature',
  'delivery_qr.customer_opened': 'Customer opened the handover code',
  'delivery_qr.opened': 'Handover code opened',
  'delivery_qr.wrong_scan': 'Wrong code scanned at a handover',
  'delivery_qr.wrong_token': 'Wrong code scanned at a handover',
  forbidden: 'Tried to open a page without permission',
  'location.purged': 'Old routes of riders deleted',
  login: 'Signed in',
  'message.sent_again': 'Sent a message again',
  'notification.preference_changed': 'Changed which emails they get',
  'order.cancelled': 'Customer stopped an order',
  'order.cancelled_by_staff': 'Stopped an order',
  'order.created': 'Placed an order',
  'order.expired_batch': 'Unpaid orders ended',
  'order.finished_by_staff': 'Finished an order without a signature',
  'order.mock_paid': 'Paid an order (test)',
  'order.accept': 'Shop accepted an order',
  'order.mark_ready': 'Shop packed an order',
  'order.pay_on_delivery': 'Placed an order, paid at the door',
  'order.reject': 'Shop declined an order',
  'order.rider_assigned': 'Shop chose a rider',
  'order.shop_delivering': 'Shop is delivering it itself',
  'order.photo_taken': 'A photo of the parcel was taken',
  'order.customer_can_receive': 'The customer said they can receive it',
  'order.customer_not_ready': 'The customer could not receive it, so it was stopped',
  'order.start_preparing': 'Shop started packing',
  'order.viewed_by_staff': 'Looked at an order',
  'pickup.completed': 'Order collected at the shop',
  'pickup.wrong_code': 'Wrong code at the shop',
  'pickup_qr.shop_opened': 'Shop opened the collection code',
  'pickup_qr.wrong_token': 'Wrong code scanned at the shop',
  'product.archived': 'Shop took an item down',
  'product.bulk_set': 'Shop changed several items',
  'product.deal_ended': 'Shop ended a deal',
  'product.deal_set': 'Shop started a deal',
  'product.image_removed': 'Shop removed a photo',
  'product.image_set': 'Shop added a photo',
  'promo.saved': 'Saved a promo code',
  'reconciliation.resolved': 'Cleared a payment that did not match',
  'refund.auto_started': 'Money sent back by itself',
  'refund.reconciled': 'Checked a refund with Paystack',
  'refund.requested': 'Started a refund',
  'refund.sent': 'Sent money back',
  'return.received_by_vendor': 'Shop got a returned item',
  'return.requested': 'Customer asked to return something',
  'review.created': 'Customer wrote a review',
  'review.hidden': 'Hid a review',
  'review.reported': 'Someone reported a review',
  'review.restored': 'Showed a review again',
  'rider.accepted_order': 'Rider took a delivery',
  'rider.bank_details_set': 'Rider changed their bank account',
  'rider.details_changed': 'Rider changed their details',
  'rider.issue_reported': 'Rider reported a problem',
  'rider.issue_resolved': 'Solved a problem on the road',
  'rider.joined_shop': 'Rider joined a shop',
  'rider.paid': 'Paid a rider',
  'rider.pay_adjusted': 'Corrected a rider’s pay',
  'rider.pool_changed': 'Changed who a rider works for',
  'rider.status_changed': 'Stopped or reinstated a rider',
  'rider.terms_acknowledged': 'Rider agreed to the rules',
  'rider.went_active': 'Rider started work',
  'rider.went_inactive': 'Rider stopped work',
  'rider_application.approved': 'Approved a rider',
  'rider_application.rejected': 'Declined a rider',
  'rider_application.submitted': 'Someone wants to ride',
  'rider_handover.confirmed': 'Rider collected an order',
  'rider_handover.qr_shown': 'Shop showed the rider’s code',
  'rider_handover.wrong_code': 'Wrong code when collecting',
  'role.granted': 'Gave a role',
  'role.revoked': 'Took a role away',
  'setting.changed': 'Changed a setting',
  'settings.changed': 'Changed a setting',
  'vendor_invites.creator': 'Made a creator invitation',
  'shop.payment_first_only': 'Made a shop payment first only',
  'shop.pay_on_delivery_back': 'Gave a shop pay on delivery again',
  'shop.premises_saved': 'Shop saved its physical address',
  'shop.upfront_allowed': 'Allowed a shop to be paid before delivery',
  'shop.upfront_stopped': 'Stopped a shop being paid before delivery',
  'vendor.auto_ready': 'Shop changed when orders are ready',
  'vendor.bank_changed': 'Shop changed its bank account',
  'vendor.bank_unlocked': 'Cleared a shop’s bank account',
  'vendor.bank_verified': 'Shop bank account checked',
  'vendor.banner_removed': 'Shop removed its banner',
  'vendor.banner_set': 'Shop changed its banner',
  'vendor.categories_changed': 'Shop changed what it sells',
  'vendor.closed_flag': 'Shop took a break or came back',
  'vendor.commission_set': 'Changed a shop’s commission',
  'vendor.delivery_fee_set': 'Shop changed its delivery price',
  'vendor.delivery_set': 'Shop changed how it delivers',
  'vendor.hours_updated': 'Shop changed its hours',
  'vendor.location_set': 'Shop changed its place',
  'vendor.paid': 'Paid a shop',
  'vendor.profile_updated': 'Shop changed its details',
  'vendor.rider_added': 'Shop added a rider',
  'vendor.rider_code_made': 'Shop made a code for a rider',
  'vendor.rider_removed': 'Shop removed a rider',
  'vendor.delivery_rider_set': 'Shop chose who gets the delivery money',
  'vendor.staff_added': 'Shop added a helper',
  'vendor.staff_asked': 'Shop asked somebody to help',
  'vendor.staff_joined': 'Somebody joined a shop’s team',
  'vendor.staff_removed': 'Shop removed a helper',
  'vendor.status_changed': 'Stopped or reopened a shop',
  'vendor.featured': 'Featured a shop on the home page',
  'vendor.unfeatured': 'Stopped featuring a shop',
  'vendor_application.approved': 'Approved a shop',
  'vendor_application.rejected': 'Declined a shop',
  'vendor_application.submitted': 'A shop wants to join',
  'vendor_invite.revoked': 'Cancelled an invitation',
  'vendor_invite.used': 'An invitation was used',
  'vendor_invites.created': 'Made invitations for shops',
}
/** For an action that has no words of its own yet: the first part of its name. */
const GROUPS: Record<string, string> = {
  account: 'Account',
  area: 'Areas',
  case: 'Report',
  delivery: 'Delivery',
  order: 'Order',
  payment: 'Payment',
  product: 'Item',
  mfa: 'Authenticator app',
  user: 'Account',
  refund: 'Money back',
  return: 'Return',
  review: 'Review',
  rider: 'Rider',
  role: 'Role',
  vendor: 'Shop',
}
/** What happened, in words; the raw name when it is new. */
export function actionWords(action: string): string {
  const known = ACTIONS[action]
  if (known) return known
  const [group = '', ...rest] = action.split('.')
  const what = rest.join(' ').replaceAll('_', ' ')
  const start = GROUPS[group]
  return start && what
    ? `${start}: ${what}`
    : (start ?? action.replace(/[._]+/g, ' ')).replace(/^\w/, (c) => c.toUpperCase())
}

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
  if (why.startsWith('customer_not_ready:')) return { title: 'The customer could not receive it' }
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

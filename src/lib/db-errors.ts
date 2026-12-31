import { amount } from './amount'
import { NO_CONTACTS, NOT_CREED } from './contact-in-text'

/** Maps database function errors to short, plain-language messages. Never leaks SQL text. */
export type DbError =
  { message?: string; details?: string | null; code?: string } | null | undefined

const MESSAGES: Record<string, string> = {
  'authentication required': 'Please sign in to continue.',
  'MFA (aal2) required': 'Please confirm your authenticator code to continue.',
  code_again: 'Type a fresh code from your authenticator app to go on.',
  account_locked: 'This account is locked. Write to us under Help.',
  contact_in: NO_CONTACTS,
  name_like_creed: NOT_CREED,
  slow_down: 'Please wait a minute before you try that again.',
  payouts_stopped:
    'Payouts are stopped at the moment. An administrator can start them again on the Guard page.',
  refunds_stopped:
    'Refunds are stopped at the moment. An administrator can start them again on the Guard page.',
  shop_code_taken: 'Somebody already has that code. Choose another.',
  shop_code_not_usable:
    'Use 3 to 20 letters and figures. Not a phone number, and not Creed’s name.',
  shop_code_in_use: 'A shop has already come with your code, so it stays as it is.',
  money_held:
    'Part of this money is held back. Look at why on the Guard page, or pay less than the free part.',
  bank_too_new:
    'The bank account was changed a short while ago. Wait until the time shown next to it, and call them first if anything looks odd.',
  refund_day_limit:
    'You have reached the most one person can send back in a day. Ask an administrator, or go on tomorrow.',
  invite_gone: 'That invitation is no longer there.',
  one_shop_only:
    'This account already works for a shop, rides, or belongs to Creed’s team, so it cannot join another shop.',
  incident_gone: 'Somebody has dealt with this already. Reload the page.',
  block_gone: 'That block has ended already.',
  hold_gone: 'That money is free already.',
  stop_gone: 'That is running already.',
  'unknown account': 'That account was not found.',
  forbidden: 'You are not allowed to do this.',
  'unknown product':
    'This item is no longer on your menu. Go back to the catalogue and open it again.',
  'invalid options': 'You can add at most 10 option groups.',
  'each option group needs': 'Each option group needs between 1 and 20 choices.',
  'invalid option group limits':
    'Check the option group: “At least” cannot be more than “At most”, and “At most” cannot be more than the number of choices.',
  invite_required: 'Opening a shop is by invitation right now. Ask Creed for your invitation link.',
  featured_full: 'Six shops are featured already. Take one off first.',
  one_business_role:
    'An account holds one role: a rider account cannot also be a shop or a customer. Use a separate account.',
  rider_has_orders:
    'This account has an order that is not finished. Wait until it is, or use a separate account for riding.',
  'vendor is not active': 'This shop is not active.',
  invalid_quantity: 'Choose a quantity between 1 and the allowed maximum.',
  product_unavailable: 'That item is not available right now.',
  invalid_option: 'One of the choices is not valid for this item.',
  option_unavailable: 'One of the choices is sold out.',
  option_selection_invalid: 'Please choose the required options for this item.',
  cart_full: 'Your cart is full. Remove something first.',
  cart_empty: 'Your cart is empty.',
  invalid_fulfilment: 'Choose pickup or delivery.',
  order_not_payable: 'This order can no longer be paid.',
  call_first: 'Call the customer first, and mark that they can receive it.',
  already_called: 'The customer already said yes. If something went wrong, report the order.',
  photo_packed_first: 'The shop has to photograph the packed parcel first.',
  photo_handover_first: 'Photograph the parcel before you hand it over.',
  fee_not_paid:
    'The customer has not paid the delivery fee yet. Call them, then wait for the tick.',
  payment_due:
    'The customer has not paid yet. Ask them to pay in the app, wait until it shows Paid, then try again.',
  pay_on_delivery_off: 'Paying when you receive the order is switched off right now.',
  pay_on_delivery_too_large: 'This order is too large to pay on delivery. Please pay now.',
  too_many_unpaid:
    'You have orders waiting to be paid at the door. Pay for those first, or pay for this one now.',
  order_not_cancellable: 'This order can no longer be cancelled.',
  mock_payments_disabled: 'Test payments are switched off.',
  application_pending: 'You already have an application waiting for review.',
  already_a_vendor: 'This account already has a shop.',
  terms_not_accepted: 'Tick the box to agree to the terms.',
  unknown_category: 'Choose a category.',
  'overlapping intervals': 'Opening times overlap. Check each day.',
  'invalid interval': 'Opening times are not valid. Closing must be after opening.',
  'too many intervals': 'Too many opening time ranges.',
  'already decided': 'This application has already been decided.',
  'cannot decide your own application': 'You cannot decide your own application.',
  already_a_rider: 'This account is already a rider.',
  rider_not_approved: 'Your rider account is not approved.',
  terms_not_acknowledged: 'Please read and accept the rider terms first.',
  terms_not_approved:
    'The rider terms are still awaiting approval, so deliveries cannot start yet. Please check back later.',
  terms_version_mismatch: 'The rider terms changed. Reload the page and read the latest version.',
  not_active: 'Start work first.',
  parcel_collected:
    'You already have this parcel, so it has to go to the customer. If you cannot, report a problem.',
  capacity_reached: 'You are carrying the most deliveries you can. Finish one first.',
  order_unavailable: 'That delivery is no longer available.',
  active_deliveries_in_progress:
    'You still have a parcel. Finish the delivery first, or report a problem.',
  token_not_needed: 'A handover code is only needed before the shop hands over the parcel.',
  tracking_not_active: 'Your place on the map is only shared during a delivery.',
  invalid_reason: 'Choose one of the listed reasons.',
  invalid_transition:
    'This order has already moved on, so that step is not possible. Refresh the page to see where it is now.',
  too_many_codes: 'You already have 5 codes waiting. Wait for one to expire, or use one first.',
  not_your_rider: 'That rider is not one of your shop’s riders.',
  code_not_found: 'That rider code is wrong or has run out of time. Ask your shop for a new one.',
  already_linked: 'This account is already linked to a shop.',
  refunds_not_available: 'If something is wrong with your order, report it instead.',
  creator_name_needed: 'Write the creator’s name, 2 to 60 letters.',
  ordering_closed:
    'Shopping is not open yet. Your cart is kept, and you get an alert when it opens.',
  note_too_long: 'Keep the note to your rider under 120 characters.',
  invalid_cart: 'We could not read your cart. Remove an item and try again.',
  invalid_label: 'Give this address a short name, such as Home (2 to 40 letters).',
  unknown_area: 'Choose your area.',
  unknown_spot: 'That pickup spot is not in the area you chose.',
  invalid_street: 'Write the street or the house, so the rider can find you.',
  invalid_pin: 'We could not read the pin on the map. Place it again.',
  pin_outside_area: 'The pin is far from the area you chose. Move the pin or change the area.',
  too_many_addresses: 'You can save ten addresses. Remove one first.',
  'unknown address': 'That address is gone. Choose another one.',
  wishlist_full: 'You have saved 200 items. Remove some first.',
  too_many_follows: 'You follow the most shops you can. Unfollow one first.',
  price_raised_recently:
    'You raised this price in the last few days, so it cannot go on deal yet. A deal must be cheaper than the price people were already seeing.',
  deal_too_small: 'Take at least 5% off for it to be a deal.',
  invalid_deal_time: 'A deal must end later than it starts and last at most 31 days.',
  invalid_bulk:
    'Check the prices for buying more: each step needs more pieces and a lower price than the one before.',
  invalid_code: 'A code is 3 to 20 letters and numbers, without spaces.',
  code_taken: 'That code is already used. Choose another.',
  invalid_promo: 'Check the offer: the discount, the dates and the limits.',
  balance_too_low: 'You have not earned enough on Creed yet to pay with your balance.',
  boosts_closed: 'Promoting items is not open yet.',
  invalid_days: 'Choose how many days.',
  too_many_products: 'Your shop has the most items it can hold. Remove some first.',
  too_many_categories: 'Choose at most eight categories.',
  invalid_vehicle: 'Choose how you deliver.',
  plate_required: 'Enter your plate number.',
  invalid_plate: 'Check the plate number.',
  invalid_name: 'Enter a name.',
  invalid_phone: 'Enter a valid Nigerian phone number, for example 0803 123 4567.',
  invalid_image: 'That picture could not be used. Try another one.',
  invalid_kinds: 'Check the kinds: each one needs a name of its own and a price.',
  premises_not_approved: 'Turn on payment before delivery for this shop first.',
  premises_address: 'Enter the full address of your shop.',
  premises_number: 'Enter the number of your shop.',
  premises_percent: 'Enter a number from 10 to 100.',
  invalid_pack: 'Say how many come in one as a whole number, like 12, or leave it empty.',
  invalid_slot: 'You can add four extra photos.',
  invalid_delivery_fee: 'Enter a delivery fee you can charge.',
  invalid_free_delivery: 'Check the amount for free delivery.',
  invalid_distance: 'Choose how far you deliver, from 1 to 100 km.',
  invalid_delivery: 'Choose who delivers your orders.',
  invalid_coordinates: 'We could not read the place on the map. Place the pin again.',
  invalid_address: 'Write the address of your shop.',
  creed_delivers: 'A Creed rider delivers this order, so you do not need to choose one.',
  invalid_commission: 'The commission must be between 0% and 30%.',
  invalid_amount: 'Enter an amount.',
  amount_over_balance: 'That is more than what is owed.',
  'cannot credit yourself': 'You cannot give credit to your own account.',
  'cannot pay yourself': 'You cannot record a payment to yourself.',
  area_exists: 'An area with that name is already there.',
  invalid_zone: 'Choose a zone.',
  invalid_radius: 'The size of the area is not valid.',
  invalid_list: 'We could not read that list. Check each line.',
  signature_required: 'Please sign first.',
  recipient_required: 'Enter the name of the person who received it.',
  adult_declaration_required: 'Confirm that you are 18 or older.',
  invalid_email: 'Enter a valid email address.',
  too_many_riders: 'Your shop has the most riders it can have.',
  unknown_reference: 'That payment was not found.',
  assignment_not_releasable: 'That delivery can no longer be given back.',
  note_required: 'Please add a short note.',
  purpose_required: 'Please describe why you need this (at least 10 characters).',
  order_not_refundable: 'This order is not in a state where a report can be started yet.',
  order_not_returnable: 'This order cannot be returned right now.',
  refund_quantity_exceeds_purchased:
    'You chose more of an item than you bought (or already asked for).',
  refund_invalid_transition: 'That step is not possible for this refund any more.',
  provider_reference_required: 'A provider reference is needed to record a successful refund.',
  return_invalid_item: 'One of the chosen items is not valid for this order.',
  return_quantity_exceeds_purchased:
    'You chose more of an item than you bought (or already asked to return).',
  return_invalid_transition: 'That step is not possible for this return any more.',
  return_not_permitted: 'Items from this kind of shop cannot be returned under the current rules.',
  description_required: 'Please describe what went wrong in at least 10 characters.',
  statement_required: 'Please write at least a few words.',
  case_already_open: 'You already have an open report of this type for this order.',
  case_closed: 'This report is closed.',
  too_many_cases: 'You have sent many reports today. Please wait before sending another.',
  too_many_statements: 'You have added the maximum number of statements to this report.',
  idempotency_conflict: 'That request key was already used for a different order.',
  'cannot decide your own case': 'You cannot decide a report you opened yourself.',
  'cannot review your own case': 'You cannot review a report you opened yourself.',
  unknown_setting: 'That setting does not exist.',
  review_not_eligible: 'Only the customer of a finished order can leave a review.',
  review_exists: 'You already reviewed this order.',
  review_own_shop: 'You cannot review your own shop.',
  review_invalid_rating: 'Choose a rating from 1 to 5.',
  review_invalid_comment: 'Keep the comment between 3 and 500 characters, or leave it empty.',
  review_not_found: 'That review was not found.',
  review_own_report: 'You cannot report your own review.',
  too_many_reviews: 'You have posted many reviews today. Please try again tomorrow.',
  too_many_reports: 'You have sent many reports today. Please try again tomorrow.',
  report_exists: 'You already reported this review.',
  report_already_resolved: 'That report has already been decided.',
  'cannot moderate your own review or report': 'You cannot decide a review or report of your own.',
  provider_not_enabled: 'Paystack is not connected yet, so no money can be sent back.',
  'a reason is required': 'Say why in a few words.',
  reason_required: 'Say why in a few words.',
  invalid_key: 'Reload the page and try again.',
  invalid_choice: 'Choose one of the answers.',
  'cannot refund yourself': 'You cannot send money back to yourself. Ask another administrator.',
  'unknown case': 'That report was not found.',
  case_invalid_transition: 'This report has moved on. Reload the page to see where it is.',
  nothing_to_refund: 'There is no money left on this order to send back.',
  refund_exceeds_received: 'That is more than what is left on this order.',
  refund_invalid_item: 'Choose pieces that were in this order and have not been paid back yet.',
  refund_in_two_parts:
    'The customer paid in two parts, and neither part is that big. Send the money back in two parts too.',
  too_late_to_cancel:
    'A rider has the parcel, so it is too late to stop this order. Use “A problem on the road” instead.',
  'value out of range': 'That is outside what is possible for this setting.',
  'own roles': 'You cannot change your own roles. Ask another administrator.',
  staff_account: 'This person works for Creed. Take the role away first.',
}

const CHECKOUT_PROBLEMS: Record<string, string | ((p: CheckoutProblem) => string)> = {
  vendor_unavailable: 'This shop is not taking orders.',
  vendor_closed: 'This shop is closed right now. Remove its items, or come back when it opens.',
  unavailable: (p) => `${named(p)} is no longer available. Remove it to continue.`,
  out_of_stock: (p) =>
    p.left
      ? `Only ${amount(p.left)} left of ${named(p)}.`
      : `${named(p)} is sold out. Remove it to continue.`,
  invalid_quantity: (p) => `Change how many you want of ${named(p)}.`,
  invalid_option: (p) => `A choice for ${named(p)} has changed. Remove it and add it again.`,
  option_unavailable: (p) => `A choice for ${named(p)} is sold out. Remove it and choose again.`,
  option_selection_invalid: (p) =>
    `${named(p)} needs a choice, such as a size. Remove it and add it again.`,
  address_missing: 'Add the address where this should be delivered.',
  area_not_served: 'We do not deliver to this area yet. Choose another address or collect it.',
  too_far: 'This address is too far for the shop. Choose another address or collect it.',
  no_rider: 'This shop has no rider yet. Choose to collect it at the shop.',
  below_minimum: 'The smallest order we can take is ₦150. Add something more.',
  promo_unknown: 'That code does not exist. Check the spelling.',
  promo_not_started: 'That code has not started yet.',
  promo_expired: 'That code has ended.',
  promo_used_up: 'That code has been used up.',
  promo_already_used: 'You have already used that code.',
  promo_first_order: 'That code is only for a first order.',
  promo_wrong_shop: 'That code is for another shop.',
  promo_min_spend: 'Your order is too small for that code.',
  promo_needs_delivery: 'That code takes money off delivery, so choose delivery to use it.',
}
const named = (p: CheckoutProblem) => (p.name ? `“${p.name}”` : 'Something in your cart')

export function friendlyDbError(
  error: DbError,
  fallback = 'Something went wrong. Please try again.',
): string {
  if (!error) return fallback
  const msg = (error.message ?? '').trim()
  if (msg === 'checkout_blocked')
    return describeProblems(parseProblems(error.details))[0] ?? fallback
  for (const [k, v] of Object.entries(MESSAGES)) if (msg === k || msg.startsWith(k)) return v
  if (error.code === '23514') return 'Some details are not valid. Please check the form.'
  if (error.code === '23505') return 'That already exists.'
  return fallback
}

export type CheckoutProblem = {
  code: string
  item_id?: string | null
  product_id?: string
  name?: string
  left?: number
  vendor_id?: string
  area?: string
}
/** One problem in plain words: what is wrong and what to do about it. */
export function describeProblem(p: CheckoutProblem): string {
  const t = CHECKOUT_PROBLEMS[p.code]
  return typeof t === 'function' ? t(p) : (t ?? 'Something in your order needs attention.')
}
export function parseProblems(details: string | null | undefined): CheckoutProblem[] {
  if (!details) return []
  try {
    const v = JSON.parse(details)
    return Array.isArray(v)
      ? v.filter((p): p is CheckoutProblem => typeof p?.code === 'string')
      : []
  } catch {
    return []
  }
}
export const describeProblems = (problems: CheckoutProblem[]): string[] => [
  ...new Set(problems.map(describeProblem)),
]

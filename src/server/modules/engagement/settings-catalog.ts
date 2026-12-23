/**
 * Every setting the owner can change, in plain words. This is only how it looks: the database checks each value again and decides
 * what may be changed. A key that is not listed here is not shown.
 */
export type SettingKind =
  | { type: 'switch'; on: string; off: string }
  | { type: 'naira'; min: number; max: number } // stored in kobo, limits in naira
  | { type: 'percent'; min: number; max: number } // stored in basis points (1% is 100), limits in percent
  | { type: 'number'; unit: string; min: number; max: number }
  | { type: 'returns' }

export type SettingGroup = 'open' | 'money' | 'safety' | 'delivery' | 'offers' | 'limits' | 'map'
export type SettingInfo = { title: string; help: string; kind: SettingKind; group: SettingGroup }

const n = (unit: string, min: number, max: number): SettingKind => ({
  type: 'number',
  unit,
  min,
  max,
})
const naira = (min: number, max: number): SettingKind => ({ type: 'naira', min, max })
const percent = (min: number, max: number): SettingKind => ({ type: 'percent', min, max })
const onOff: SettingKind = { type: 'switch', on: 'On', off: 'Off' }

export const SETTING_INFO: Record<string, SettingInfo> = {
  ordering_open: {
    group: 'open',
    title: 'Ordering',
    help: 'While it is closed people can look around and fill a cart, but nobody can order. Administrators can still place an order to test.',
    kind: { type: 'switch', on: 'Open', off: 'Closed' },
  },
  vendor_invite_only: {
    group: 'open',
    title: 'Who can open a shop',
    help: 'You approve every shop yourself, whichever you choose here.',
    kind: { type: 'switch', on: 'Only with an invitation link', off: 'Anyone can ask' },
  },
  pay_on_delivery_enabled: {
    group: 'open',
    title: 'Paying at the door',
    help: 'The customer pays in the app when the rider is there. Food is always paid before.',
    kind: onOff,
  },
  pay_on_delivery_max_kobo: {
    group: 'open',
    title: 'Largest order that can be paid at the door',
    help: 'Bigger orders are paid first, so that a rider does not travel for nothing.',
    kind: naira(1_000, 1_000_000),
  },
  vendor_commission_bps: {
    group: 'money',
    title: 'What Creed keeps from a sale',
    help: 'A part of the price of the items; delivery is not counted. A new rate counts for orders that finish from now on. You can give one shop its own rate on the page of that shop.',
    kind: percent(0, 30),
  },
  payment_split_enabled: {
    group: 'money',
    title: 'Paystack pays the shops',
    help: 'On: Paystack sends each shop its part by itself on the next working day, and you no longer pay shops by hand. Switch it on only after a small real payment has worked. Money that Paystack has sent cannot be held back by the guard any more.',
    kind: onOff,
  },
  monthly_goal_kobo: {
    group: 'money',
    title: 'Sales goal for a month',
    help: 'The line on your first page shows how far this month is.',
    kind: naira(10_000, 9_999_999_999),
  },
  bank_change_wait_hours: {
    group: 'safety',
    title: 'Waiting time for a new bank account',
    help: 'When a shop or a rider changes the account, nothing is paid into the new one before this time is over. They get an email at once, so a thief cannot take the money unseen.',
    kind: n('hours', 0, 168),
  },
  staff_refund_day_kobo: {
    group: 'safety',
    title: 'Most that one person can send back in a day',
    help: 'So that a stolen team account cannot empty Creed. The guard tells you when somebody reaches it.',
    kind: naira(10_000, 100_000_000),
  },
  delivery_base_kobo: {
    group: 'delivery',
    title: 'Price of a short trip',
    help: 'What a customer pays when the shop is close.',
    kind: naira(0, 10_000),
  },
  delivery_base_km: {
    group: 'delivery',
    title: 'How far a short trip goes',
    help: 'Up to this distance the price above is all the customer pays.',
    kind: n('km', 0, 20),
  },
  delivery_per_km_kobo: {
    group: 'delivery',
    title: 'Each kilometre after that',
    help: 'Added for every kilometre beyond the short trip. The sum is rounded up to the next ₦50.',
    kind: naira(0, 2_000),
  },
  delivery_max_km: {
    group: 'delivery',
    title: 'Longest trip',
    help: 'A customer who lives further away cannot order from that shop.',
    kind: n('km', 1, 100),
  },
  rider_share_bps: {
    group: 'delivery',
    title: 'The rider’s part of the delivery price',
    help: 'The rest stays with Creed. A new part counts for deliveries that finish from now on.',
    kind: percent(0, 100),
  },
  referral_enabled: {
    group: 'offers',
    title: 'Invite a friend',
    help: 'A new customer who comes with a friend’s link gets money off the first order. The friend gets credit when that order has arrived. Creed pays for both.',
    kind: onOff,
  },
  referral_give_kobo: {
    group: 'offers',
    title: 'What the new customer gets',
    help: 'Money off their first order.',
    kind: naira(0, 10_000),
  },
  referral_get_kobo: {
    group: 'offers',
    title: 'What the friend gets',
    help: 'Credit to spend on Creed.',
    kind: naira(0, 10_000),
  },
  referral_min_order_kobo: {
    group: 'offers',
    title: 'Smallest first order for that',
    help: 'So that nobody makes accounts only for the gift.',
    kind: naira(0, 1_000_000),
  },
  birthday_gift_kobo: {
    group: 'offers',
    title: 'Birthday gift',
    help: 'Credit that a customer finds on their birthday. With 0 they only get the good wishes.',
    kind: naira(0, 10_000),
  },
  cart_reminders_enabled: {
    group: 'offers',
    title: 'Remind people of a cart they left',
    help: 'One message a day after they left, only to people who want to hear about offers.',
    kind: onOff,
  },
  boost_enabled: {
    group: 'offers',
    title: 'Shops can pay for a place at the top',
    help: 'The item is marked “Sponsored” and shows first where it fits.',
    kind: onOff,
  },
  boost_day_price_kobo: {
    group: 'offers',
    title: 'Price of a day at the top',
    help: 'Paid by the shop, from its balance or with Paystack.',
    kind: naira(100, 100_000),
  },
  vendor_response_hours: {
    group: 'limits',
    title: 'Time a shop has to accept',
    help: 'After that the order is stopped and the customer gets the money back.',
    kind: n('hours', 1, 48),
  },
  unpaid_order_expiry_minutes: {
    group: 'limits',
    title: 'Time a customer has to pay',
    help: 'After that the order is dropped and the items are back on the shelf.',
    kind: n('minutes', 5, 1440),
  },
  max_cart_item_quantity: {
    group: 'limits',
    title: 'Most pieces of one item in a cart',
    help: 'Protects a shop from an order it cannot fill.',
    kind: n('pieces', 1, 500),
  },
  typed_signature_enabled: {
    group: 'limits',
    title: 'Typing a name instead of signing',
    help: 'For a receiver who cannot draw a signature on the phone.',
    kind: onOff,
  },
  return_policy: {
    group: 'limits',
    title: 'What can be returned',
    help: 'Customers see this on the page of each item.',
    kind: { type: 'returns' },
  },
  default_geofence_radius_m: {
    group: 'map',
    title: 'How close a rider must be to have arrived',
    help: 'Used for places without a size of their own.',
    kind: n('metres', 10, 500),
  },
  arrival_max_accuracy_m: {
    group: 'map',
    title: 'How exact the phone must be to count as arrived',
    help: 'A phone that is less sure than this does not count.',
    kind: n('metres', 5, 200),
  },
  arrival_max_age_seconds: {
    group: 'map',
    title: 'How old a position may be to count as arrived',
    help: '',
    kind: n('seconds', 5, 120),
  },
  location_send_interval_seconds: {
    group: 'map',
    title: 'How often a rider’s phone sends its place',
    help: 'Lower moves smoother on the map and uses more battery and data.',
    kind: n('seconds', 5, 300),
  },
  location_min_interval_seconds: {
    group: 'map',
    title: 'Shortest time between two places',
    help: '',
    kind: n('seconds', 1, 60),
  },
  location_max_accuracy_m: {
    group: 'map',
    title: 'Places less exact than this are not used',
    help: '',
    kind: n('metres', 5, 500),
  },
  location_max_age_seconds: {
    group: 'map',
    title: 'Places older than this are not used',
    help: '',
    kind: n('seconds', 5, 600),
  },
  location_stale_after_seconds: {
    group: 'map',
    title: 'When the map says the place is old',
    help: '',
    kind: n('seconds', 10, 600),
  },
  location_history_retention_hours: {
    group: 'map',
    title: 'How long a rider’s route is kept',
    help: 'After that it is deleted.',
    kind: n('hours', 1, 720),
  },
  handover_token_ttl_minutes: {
    group: 'map',
    title: 'How long a pickup code works',
    help: 'The code a rider or customer shows at the shop.',
    kind: n('minutes', 5, 720),
  },
  delivery_proof_ttl_minutes: {
    group: 'map',
    title: 'How long the signing page stays open',
    help: '',
    kind: n('minutes', 5, 120),
  },
}
export const EDITABLE_SETTINGS = Object.keys(SETTING_INFO)

export const SETTING_GROUPS: { group: SettingGroup; title: string }[] = [
  { group: 'open', title: 'Open or closed' },
  { group: 'money', title: 'Money' },
  { group: 'safety', title: 'Protection' },
  { group: 'delivery', title: 'Delivery' },
  { group: 'offers', title: 'Bring people back' },
  { group: 'limits', title: 'Times and limits' },
  { group: 'map', title: 'Map and codes' },
]

export type ReturnRule = 'returnable' | 'not_returnable' | 'case_by_case'
export type ReturnRules = { default: ReturnRule; categories?: Record<string, ReturnRule> }
export const RETURN_WORDS: Record<ReturnRule, string> = {
  returnable: 'Can be returned',
  case_by_case: 'The shop and Creed decide each time',
  not_returnable: 'Cannot be returned',
}

/** The value as it is written on the page. */
export function showValue(kind: SettingKind, value: unknown): string {
  const v = Number(value)
  switch (kind.type) {
    case 'switch':
      return value === true ? kind.on : kind.off
    case 'naira':
      return `₦${(v / 100).toLocaleString('en-NG')}`
    case 'percent':
      return `${v / 100}%`
    case 'number':
      return `${v.toLocaleString('en-NG')} ${v === 1 ? kind.unit.replace(/s$/, '') : kind.unit}`
    case 'returns': {
      const r = value as ReturnRules | null
      const never = Object.values(r?.categories ?? {}).filter((x) => x === 'not_returnable').length
      return `${RETURN_WORDS[r?.default ?? 'case_by_case']}${never ? `, except in ${never} ${never === 1 ? 'category' : 'categories'}` : ''}`
    }
  }
}

/** Turns what was typed into the value the database keeps, or says what is wrong. */
export function readSetting(
  kind: SettingKind,
  raw: string,
): { ok: true; value: unknown } | { ok: false; error: string } {
  if (kind.type === 'switch') return { ok: true, value: raw === 'true' }
  if (kind.type === 'returns') {
    try {
      return { ok: true, value: JSON.parse(raw) as unknown }
    } catch {
      return { ok: false, error: 'Choose what can be returned.' }
    }
  }
  const v = Number(raw.replace(/[₦,%\s]/g, ''))
  if (raw.trim() === '' || !Number.isFinite(v)) return { ok: false, error: 'Enter a number.' }
  if (v < kind.min || v > kind.max) {
    const say = (x: number) =>
      kind.type === 'naira'
        ? `₦${x.toLocaleString('en-NG')}`
        : `${x.toLocaleString('en-NG')}${kind.type === 'percent' ? '%' : ` ${kind.unit}`}`
    return { ok: false, error: `Choose something from ${say(kind.min)} to ${say(kind.max)}.` }
  }
  return { ok: true, value: Math.round(kind.type === 'number' ? v : v * 100) }
}

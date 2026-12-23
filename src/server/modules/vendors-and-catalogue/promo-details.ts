/** A promo code as it is typed on the form. Pure, so it can be tested. */
import { nairaToKobo } from '@/server/modules/shared/money-input'
import { dealEnd } from './item-details'

export const PROMO_KINDS = ['percent', 'amount', 'free_delivery'] as const
export type PromoKind = (typeof PROMO_KINDS)[number]
export const PROMO_DAYS = [7, 14, 30, 90] as const
/** ₦50, the smallest discount that is worth a code */
const LEAST = 5_000

export type PromoDetails = {
  code: string
  kind: PromoKind
  percentBps: number | null
  amountKobo: number | null
  maxDiscountKobo: number | null
  minSpendKobo: number
  /** null means it runs until it is switched off */
  ends: string | null
  maxUses: number | null
  perCustomer: number
  firstOrderOnly: boolean
}
type Refused = { ok: false; error: string; field: string }

export function parsePromo(
  fd: FormData,
  { creed, now = new Date() }: { creed: boolean; now?: Date },
): { ok: true; promo: PromoDetails } | Refused {
  const read = (key: string) =>
    String(fd.get(key) ?? '')
      .trim()
      .slice(0, 40)
  const no = (error: string, field: string): Refused => ({ ok: false, error, field })
  const code = read('code')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
  if (code.length < 3 || code.length > 20)
    return no('A code is 3 to 20 letters and numbers, like KASUWA10.', 'code')
  const kind = read('kind') as PromoKind
  if (!PROMO_KINDS.includes(kind)) return no('Choose what customers get.', 'kind')
  const percent = Number(read('percent'))
  if (kind === 'percent' && !(Number.isInteger(percent) && percent >= 1 && percent <= 90))
    return no('Enter how much percent off, from 1 to 90.', 'percent')
  const money = (key: string) => (read(key) === '' ? null : nairaToKobo(read(key)))
  const amount = money('amount')
  if (kind === 'amount' && (!amount || amount < LEAST))
    return no('Enter how much money off, at least ₦50.', 'amount')
  const min = money('minSpend')
  if (read('minSpend') !== '' && min === null)
    return no('Enter the smallest order in naira, or leave it empty.', 'minSpend')
  if (kind === 'amount' && (min ?? 0) < (amount ?? 0) * (creed ? 1 : 2))
    return no(
      creed
        ? 'The smallest order must be at least the money off.'
        : 'Ask for an order of at least twice the money off, so you do not sell at a loss.',
      'minSpend',
    )
  const most = money('maxDiscount')
  if (kind !== 'amount' && read('maxDiscount') !== '' && (!most || most < LEAST))
    return no('Enter ₦50 or more, or leave it empty.', 'maxDiscount')
  const whole = (key: string) => (/^\d{1,6}$/.test(read(key)) ? Number(read(key)) : null)
  const uses = whole('maxUses')
  if (read('maxUses') !== '' && !uses)
    return no('Enter how many times it can be used, or leave it empty.', 'maxUses')
  const days = Number(read('days'))
  if (read('days') !== '' && !(PROMO_DAYS as readonly number[]).includes(days))
    return no('Choose how long it works.', 'days')
  return {
    ok: true,
    promo: {
      code,
      kind,
      percentBps: kind === 'percent' ? percent * 100 : null,
      amountKobo: kind === 'amount' ? amount : null,
      maxDiscountKobo: kind === 'amount' ? null : most,
      minSpendKobo: min ?? 0,
      ends: read('days') === '' ? null : dealEnd(days, now).toISOString(),
      maxUses: uses,
      perCustomer: fd.get('again') === 'on' ? 50 : 1,
      firstOrderOnly: fd.get('firstOnly') === 'on',
    },
  }
}

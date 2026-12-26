import 'server-only'
import { z } from 'zod'
import { paystackConfig } from '@/lib/env'
import { logger } from '@/lib/logger'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import type { PaystackSplit } from './split'

export class PaymentsUnavailable extends Error {}

const initResponse = z.object({
  status: z.literal(true),
  data: z.object({
    authorization_url: z.url(),
    access_code: z.string().min(1),
    reference: z.string().min(1),
  }),
})
const verifyResponse = z.object({
  status: z.literal(true),
  data: z.object({
    status: z.string(),
    amount: z.number().int(),
    currency: z.string(),
    reference: z.string(),
    id: z.union([z.number(), z.string()]).optional(),
  }),
})

/** Paystack turns our key away: it was changed over there (401), or it may not do this (403). The money itself is not at fault: try again later. */
export class KeyRefused extends Error {
  constructor(
    readonly status: number,
    why: string,
  ) {
    super(`Paystack turned the key away (${status}): ${why}`)
  }
}

/** Paystack has never heard of this payment: it was prepared here and never opened there. */
export class ReferenceUnknown extends Error {}

const PURPOSE = [
  ['/refund', 'refund'],
  ['/subaccount', 'share'],
  ['/bank', 'bank'],
] as const

/** One question to Paystack. A key that it turns away stops the money of the whole town, so the guard tells the owner at once. */
async function ask(path: string, method: 'GET' | 'POST' | 'PUT', json: unknown, wait: number) {
  const cfg = paystackConfig()
  if (!cfg) throw new PaymentsUnavailable('Paystack is not configured')
  const res = await fetch(cfg.baseUrl + path, {
    method,
    headers: {
      Authorization: `Bearer ${cfg.secretKey}`,
      ...(json ? { 'Content-Type': 'application/json' } : {}),
    },
    body: json ? JSON.stringify(json) : undefined,
    signal: AbortSignal.timeout(wait),
    cache: 'no-store',
  })
  const body: unknown = await res.json().catch(() => null)
  // Paystack says why in `message` (never anything secret): keep it so the logs show the reason
  const why = String((body as { message?: unknown } | null)?.message ?? '').slice(0, 200)
  if (res.status === 401 || res.status === 403) {
    const { error } = await createSupabaseServiceClient().rpc('payment_key_refused', {
      p_what: PURPOSE.find(([start]) => path.startsWith(start))?.[1] ?? 'pay',
      p_answer: why || `error ${res.status}`,
    })
    if (error) logger.error('the guard was not told about the key', { code: error.code })
    throw new KeyRefused(res.status, why)
  }
  return { status: res.status, ok: res.ok, body, why }
}

async function call(path: string, method: 'GET' | 'POST' | 'PUT' = 'GET', json?: unknown) {
  const res = await ask(path, method, json, 10_000)
  if (!res.ok) throw new Error(`Paystack responded ${res.status}${res.why ? `: ${res.why}` : ''}`)
  return res.body
}

/** amountKobo comes from the database order row, never from the browser. */
export async function initializeTransaction(a: {
  email: string
  amountKobo: number
  reference: string
  callbackUrl: string
  orderNumber: string
  /** Gives each shop's own Paystack sub-account its share (see split.ts). Absent: everything stays in the main account. */
  split?: PaystackSplit | null
}) {
  const json = await call('/transaction/initialize', 'POST', {
    email: a.email,
    amount: a.amountKobo,
    currency: 'NGN',
    reference: a.reference,
    callback_url: a.callbackUrl,
    metadata: { order_number: a.orderNumber },
    ...(a.split ? { split: a.split } : {}),
  })
  const r = initResponse.parse(json).data
  if (r.reference !== a.reference) throw new Error('Paystack returned a different reference')
  return r
}

export async function verifyTransaction(reference: string) {
  const path = `/transaction/verify/${encodeURIComponent(reference)}`
  const res = await ask(path, 'GET', undefined, 10_000)
  if ((res.status === 400 || res.status === 404) && /not found/i.test(res.why))
    throw new ReferenceUnknown(reference)
  if (!res.ok) throw new Error(`Paystack responded ${res.status}${res.why ? `: ${res.why}` : ''}`)
  const r = verifyResponse.parse(res.body).data
  if (r.reference !== reference) throw new Error('Paystack returned a different reference')
  return r
}

const banksResponse = z.object({
  status: z.literal(true),
  data: z.array(
    z.object({ name: z.string().min(1), code: z.string().min(1), active: z.boolean().optional() }),
  ),
})
const resolveResponse = z.object({
  status: z.literal(true),
  data: z.object({ account_name: z.string().min(1), account_number: z.string().min(1) }),
})

export type Bank = { name: string; code: string }

/** Nigerian banks Paystack can look up. Sorted by name. */
export async function listBanks(): Promise<Bank[]> {
  const json = await call('/bank?country=nigeria&currency=NGN&perPage=100')
  return banksResponse
    .parse(json)
    .data.filter((b) => b.active !== false)
    .map((b) => ({ name: b.name, code: b.code }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The name the bank has on file for this account, or null when Paystack cannot find it. */
export async function resolveAccountName(number: string, bankCode: string): Promise<string | null> {
  const res = await ask(
    `/bank/resolve?account_number=${encodeURIComponent(number)}&bank_code=${encodeURIComponent(bankCode)}`,
    'GET',
    undefined,
    10_000,
  )
  if (res.status === 422 || res.status === 404) return null
  if (!res.ok) throw new Error(`Paystack responded ${res.status}`)
  return resolveResponse.parse(res.body).data.account_name.toUpperCase()
}

// ---------------------------------------------------------------- the bank accounts shops are paid into
const subaccountResponse = z.object({
  status: z.literal(true),
  data: z.object({ subaccount_code: z.string().min(1) }),
})

/** A Paystack sub-account for a shop's bank account: that shop's share of a payment settles straight into it. Created once. */
export async function createSubaccount(a: {
  businessName: string
  bankCode: string
  accountNumber: string
  commissionPercent: number
}): Promise<string> {
  const r = await ask(
    '/subaccount',
    'POST',
    {
      business_name: a.businessName.slice(0, 100),
      settlement_bank: a.bankCode,
      bank_code: a.bankCode,
      account_number: a.accountNumber,
      // required by Paystack; the real amounts are sent with every payment (a flat split), this is only the fallback
      percentage_charge: a.commissionPercent,
      description: 'Creed payout',
    },
    15_000,
  )
  const made = subaccountResponse.safeParse(r.body)
  if (!r.ok || !made.success)
    throw new Error(
      `Paystack could not create the sub-account (${r.status}${r.why ? `: ${r.why}` : ''})`,
    )
  return made.data.data.subaccount_code
}

/** Keeps a sub-account's fallback percentage in step with the platform commission (the real amounts are sent with every payment). */
export async function setSubaccountPercent(code: string, percent: number): Promise<void> {
  await call(`/subaccount/${encodeURIComponent(code)}`, 'PUT', { percentage_charge: percent })
}

/** Switches a shop's old sub-account off at Paystack (it is no longer used for any payment). Never throws: a failure is only logged by the caller. */
export async function deactivateSubaccount(code: string): Promise<void> {
  await call(`/subaccount/${encodeURIComponent(code)}`, 'PUT', { active: false })
}

// ---- refunds (return a customer's payment) -------------------------------------------------------------------------------
const refundRow = z
  .object({ id: z.union([z.number(), z.string()]).optional(), status: z.string().optional() })
  .passthrough()
const refundEnvelope = z.object({
  status: z.boolean(),
  data: z.union([refundRow, z.array(refundRow)]).nullish(),
})
export type RefundOutcome = {
  /** `needs_account`: after a bank transfer Paystack may not know where to send the money until a person types the account there */
  state: 'processed' | 'pending' | 'failed' | 'needs_account'
  ref: string | null
}
/** Paystack said no (a 4xx answer): retrying the same call will not help. */
export class RefundRejected extends Error {}
/** Paystack has a refund with this number already. That is not a no. */
class RefundExists extends RefundRejected {}

export function refundState(s: unknown): RefundOutcome['state'] {
  const v = typeof s === 'string' ? s.toLowerCase() : ''
  if (v === 'processed') return 'processed'
  if (v === 'failed') return 'failed'
  if (v === 'needs-attention') return 'needs_account'
  return 'pending' // pending, processing: wait for the webhook / the next check
}

async function refundCall(path: string, method: 'GET' | 'POST', json?: unknown, wait = 15_000) {
  const res = await ask(path, method, json, wait)
  const parsed = refundEnvelope.safeParse(res.body)
  const body = parsed.success ? parsed.data : null
  if (res.status === 409) throw new RefundExists('This refund is there already')
  // 408 and 429 only mean "not now"
  if (res.status >= 400 && res.status < 500 && ![408, 429].includes(res.status))
    throw new RefundRejected(res.why || `Paystack answered ${res.status}`)
  if (!res.ok || !body?.status) throw new Error(`Paystack responded ${res.status}`)
  return body
}

const outcomeOf = (row: z.infer<typeof refundRow> | null | undefined): RefundOutcome => ({
  state: refundState(row?.status),
  ref: row?.id !== undefined && row.id !== null ? `paystack-refund-${row.id}` : null,
})
const rowOf = (data: z.infer<typeof refundEnvelope>['data']) =>
  Array.isArray(data) ? data[0] : data

/**
 * Asks Paystack to send `amountKobo` of the payment with this reference back to the customer. `id` is our own number of the refund.
 * Paystack takes a number only once, so asking again after an answer got lost never sends the money twice.
 */
export async function createRefund(a: {
  id: string
  reference: string
  amountKobo: number
  note: string
}): Promise<RefundOutcome> {
  try {
    const body = await refundCall('/refund', 'POST', {
      transaction: a.reference,
      amount: a.amountKobo,
      reference: a.id,
      customer_note: a.note.slice(0, 200),
      merchant_note: 'Sent from Creed',
    })
    return outcomeOf(rowOf(body.data))
  } catch (e) {
    if (e instanceof KeyRefused || (e instanceof RefundRejected && !(e instanceof RefundExists)))
      throw e
    const there = await findRefund(a.id).catch(() => null)
    if (there) return there
    throw e instanceof RefundExists ? new Error('Paystack did not show the refund') : e
  }
}

/** The refund with our own number, or null when Paystack never got it. */
export async function findRefund(id: string): Promise<RefundOutcome | null> {
  const body = await refundCall(
    `/refund?reference=${encodeURIComponent(id)}`,
    'GET',
    undefined,
    8_000,
  )
  const row = rowOf(body.data)
  return row ? outcomeOf(row) : null
}

/** What Paystack says about a refund we asked for earlier (by the id it gave us). */
export async function fetchRefund(providerRef: string): Promise<RefundOutcome> {
  const id = providerRef.replace(/^paystack-refund-/, '')
  const body = await refundCall(`/refund/${encodeURIComponent(id)}`, 'GET')
  return { state: refundState(rowOf(body.data)?.status), ref: providerRef }
}

import 'server-only'
import { z } from 'zod'
import { paystackConfig } from '@/lib/env'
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

async function call(path: string, init: RequestInit & { json?: unknown } = {}) {
  const cfg = paystackConfig()
  if (!cfg) throw new PaymentsUnavailable('Paystack is not configured')
  const res = await fetch(cfg.baseUrl + path, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${cfg.secretKey}`,
      ...(init.json ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.json ? JSON.stringify(init.json) : undefined,
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  })
  if (!res.ok) {
    // Paystack says why in `message` (never anything secret): keep it so the logs show the reason
    const why = await res.json().then(
      (j: { message?: unknown }) => String(j?.message ?? '').slice(0, 200),
      () => '',
    )
    throw new Error(`Paystack responded ${res.status}${why ? `: ${why}` : ''}`)
  }
  return res.json() as Promise<unknown>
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
  const json = await call('/transaction/initialize', {
    method: 'POST',
    json: {
      email: a.email,
      amount: a.amountKobo,
      currency: 'NGN',
      reference: a.reference,
      callback_url: a.callbackUrl,
      metadata: { order_number: a.orderNumber },
      ...(a.split ? { split: a.split } : {}),
    },
  })
  const r = initResponse.parse(json).data
  if (r.reference !== a.reference) throw new Error('Paystack returned a different reference')
  return r
}

export async function verifyTransaction(reference: string) {
  const json = await call(`/transaction/verify/${encodeURIComponent(reference)}`)
  const r = verifyResponse.parse(json).data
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
  const cfg = paystackConfig()
  if (!cfg) throw new PaymentsUnavailable('Paystack is not configured')
  const res = await fetch(
    `${cfg.baseUrl}/bank/resolve?account_number=${encodeURIComponent(number)}&bank_code=${encodeURIComponent(bankCode)}`,
    {
      headers: { Authorization: `Bearer ${cfg.secretKey}` },
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
    },
  )
  if (res.status === 422 || res.status === 404) return null
  if (!res.ok) throw new Error(`Paystack responded ${res.status}`)
  return resolveResponse.parse(await res.json()).data.account_name.toUpperCase()
}

// ---------------------------------------------------------------- the bank accounts shops are paid into
const envelope = z.object({
  status: z.boolean(),
  message: z.string().optional(),
  data: z
    .object({
      subaccount_code: z.string().optional(),
    })
    .partial()
    .optional(),
})

async function raw(path: string, method: 'GET' | 'POST', json?: unknown) {
  const cfg = paystackConfig()
  if (!cfg) throw new PaymentsUnavailable('Paystack is not configured')
  const res = await fetch(cfg.baseUrl + path, {
    method,
    headers: {
      Authorization: `Bearer ${cfg.secretKey}`,
      ...(json ? { 'Content-Type': 'application/json' } : {}),
    },
    body: json ? JSON.stringify(json) : undefined,
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
  })
  const body = envelope.safeParse(await res.json().catch(() => null))
  return { status: res.status, ok: res.ok, body: body.success ? body.data : null }
}

/** A Paystack sub-account for a shop's bank account: that shop's share of a payment settles straight into it. Created once. */
export async function createSubaccount(a: {
  businessName: string
  bankCode: string
  accountNumber: string
  commissionPercent: number
}): Promise<string> {
  const r = await raw('/subaccount', 'POST', {
    business_name: a.businessName.slice(0, 100),
    settlement_bank: a.bankCode,
    bank_code: a.bankCode,
    account_number: a.accountNumber,
    // required by Paystack; the real amounts are sent with every payment (a flat split), this is only the fallback
    percentage_charge: a.commissionPercent,
    description: 'Creed shop',
  })
  const code = r.body?.data?.subaccount_code
  if (!r.ok || !code)
    throw new Error(
      `Paystack could not create the sub-account (${r.status}${r.body?.message ? `: ${r.body.message.slice(0, 200)}` : ''})`,
    )
  return code
}

/** Keeps a sub-account's fallback percentage in step with the platform commission (the real amounts are sent with every payment). */
export async function setSubaccountPercent(code: string, percent: number): Promise<void> {
  await call(`/subaccount/${encodeURIComponent(code)}`, {
    method: 'PUT',
    json: { percentage_charge: percent },
  })
}

/** Switches a shop's old sub-account off at Paystack (it is no longer used for any payment). Never throws: a failure is only logged by the caller. */
export async function deactivateSubaccount(code: string): Promise<void> {
  await call(`/subaccount/${encodeURIComponent(code)}`, { method: 'PUT', json: { active: false } })
}

// ---- refunds (return a customer's payment) -------------------------------------------------------------------------------
const refundRow = z
  .object({ id: z.union([z.number(), z.string()]).optional(), status: z.string().optional() })
  .passthrough()
const refundEnvelope = z.object({
  status: z.boolean(),
  message: z.string().optional(),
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
  const parsed = refundEnvelope.safeParse(await res.json().catch(() => null))
  const body = parsed.success ? parsed.data : null
  if (res.status === 409) throw new RefundExists('This refund is there already')
  // 408 and 429 only mean "not now"
  if (res.status >= 400 && res.status < 500 && ![408, 429].includes(res.status))
    throw new RefundRejected((body?.message ?? `Paystack answered ${res.status}`).slice(0, 200))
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
    if (e instanceof RefundRejected && !(e instanceof RefundExists)) throw e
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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
const told = vi.fn(async (_name: string, _args: unknown) => ({ error: null }))
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => ({ rpc: told }),
}))
import {
  KeyRefused,
  RefundRejected,
  createRefund,
  createSubaccount,
  listBanks,
  refundState,
  resolveAccountName,
  verifyTransaction,
} from './paystack'

const OURS = '5f0c8a1e-7d1b-4c55-9f0e-2f4f0a1b2c3d'

describe('refundState', () => {
  it('folds Paystack words into processed, failed, waiting for an account, and pending', () => {
    expect(refundState('processed')).toBe('processed')
    expect(refundState('failed')).toBe('failed')
    expect(refundState('needs-attention')).toBe('needs_account')
    for (const w of ['pending', 'processing', undefined, 'new-word'])
      expect(refundState(w)).toBe('pending')
  })
})

describe('createRefund', () => {
  const real = process.env.PAYSTACK_SECRET_KEY
  beforeEach(() => {
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_unit_test_key_123'
    told.mockClear()
  })
  afterEach(() => {
    process.env.PAYSTACK_SECRET_KEY = real
    vi.restoreAllMocks()
  })
  const reply = (status: number, body: unknown) =>
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status }))

  it('asks Paystack for the payment reference and exact amount, and returns its refund id', async () => {
    const f = reply(200, { status: true, data: { id: 991, status: 'pending' } })
    const r = await createRefund({
      id: OURS,
      reference: 'CRG-REF-1',
      amountKobo: 300000,
      note: 'The shop declined your order.',
    })
    expect(r).toEqual({ state: 'pending', ref: 'paystack-refund-991' })
    const [url, init] = f.mock.calls[0] as [string, RequestInit]
    expect(url).toMatch(/\/refund$/)
    expect(JSON.parse(String(init.body))).toMatchObject({
      transaction: 'CRG-REF-1',
      amount: 300000,
      reference: OURS, // Paystack takes a number only once
    })
  })
  it('when an answer got lost, the same refund is found again instead of paid twice', async () => {
    const f = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        Response.json({ status: false, message: 'already exists' }, { status: 409 }),
      )
      .mockResolvedValueOnce(
        Response.json({ status: true, data: [{ id: 7, status: 'processed' }] }),
      )
    const ask = { id: OURS, reference: 'CRG-REF-1', amountKobo: 100, note: 'x' }
    expect(await createRefund(ask)).toEqual({ state: 'processed', ref: 'paystack-refund-7' })
    expect(String(f.mock.calls[1]![0])).toMatch(new RegExp(`/refund\\?reference=${OURS}$`))
    // no answer at all, but Paystack has it
    f.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(
      Response.json({ status: true, data: [{ id: 8, status: 'pending' }] }),
    )
    expect(await createRefund(ask)).toEqual({ state: 'pending', ref: 'paystack-refund-8' })
    // no answer, and nothing there: it is asked again later
    f.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(
      Response.json({ status: true, data: [] }),
    )
    const e = await createRefund(ask).catch((x) => x)
    expect(e).toBeInstanceOf(Error)
    expect(e).not.toBeInstanceOf(RefundRejected)
  })
  it('a processed refund is reported as processed', async () => {
    reply(200, { status: true, data: { id: 5, status: 'processed' } })
    expect(
      (await createRefund({ id: OURS, reference: 'CRG-REF-1', amountKobo: 100, note: 'x' })).state,
    ).toBe('processed')
  })
  it('a 4xx answer is a refusal (do not retry); a 5xx answer is a plain error (retry later)', async () => {
    reply(400, { status: false, message: 'Transaction has already been fully reversed' })
    await expect(
      createRefund({ id: OURS, reference: 'CRG-REF-1', amountKobo: 100, note: 'x' }),
    ).rejects.toBeInstanceOf(RefundRejected)
    for (const later of [503, 429]) {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
        Response.json({ status: false }, { status: later }),
      )
      const ask = { id: OURS, reference: 'CRG-REF-1', amountKobo: 100, note: 'x' }
      const e = await createRefund(ask).catch((x) => x)
      expect(e).toBeInstanceOf(Error)
      expect(e, String(later)).not.toBeInstanceOf(RefundRejected)
    }
    expect(told).not.toHaveBeenCalled()
  })
  it('a key that Paystack turns away is no refusal of the refund, and the guard hears of it once', async () => {
    for (const status of [401, 403]) {
      told.mockClear()
      const f = reply(status, { status: false, message: 'Invalid key' })
      f.mockClear()
      const ask = { id: OURS, reference: 'CRG-REF-1', amountKobo: 100, note: 'x' }
      const e = await createRefund(ask).catch((x) => x)
      expect(e).toBeInstanceOf(KeyRefused)
      expect(e).not.toBeInstanceOf(RefundRejected)
      expect(f).toHaveBeenCalledTimes(1)
      expect(told.mock.calls).toEqual([
        ['payment_key_refused', { p_what: 'refund', p_answer: 'Invalid key' }],
      ])
    }
  })
  it('says what Creed wanted to do when the key was turned away', async () => {
    const wanted = async (what: () => Promise<unknown>) => {
      told.mockClear()
      reply(403, { message: 'This restricted key is not permitted to perform this action' })
      await expect(what()).rejects.toBeInstanceOf(KeyRefused)
      return (told.mock.calls[0]![1] as { p_what: string }).p_what
    }
    expect(await wanted(() => verifyTransaction('CRG-REF-1'))).toBe('pay')
    expect(await wanted(() => listBanks())).toBe('bank')
    expect(await wanted(() => resolveAccountName('0123456789', '058'))).toBe('bank')
    const shop = { businessName: 'x', bankCode: '058', accountNumber: '0123456789' }
    expect(await wanted(() => createSubaccount({ ...shop, commissionPercent: 5 }))).toBe('share')
  })
})

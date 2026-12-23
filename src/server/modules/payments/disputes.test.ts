import { describe, expect, it } from 'vitest'
import { isOurs, readDispute } from './disputes'

/** Shaped like the messages in Paystack's documentation. */
const message = (event: string, data: Record<string, unknown> = {}) => ({
  event,
  data: {
    id: 358950,
    refund_amount: 5800,
    currency: 'NGN',
    status: 'awaiting-merchant-feedback',
    resolution: null,
    domain: 'live',
    transaction: {
      id: 896467688,
      reference: 'CRG-0a1b2c3d4e5f',
      amount: 580000,
      status: 'success',
    },
    transaction_reference: null,
    category: null,
    dueAt: '2026-12-24T18:00:00.000Z',
    resolvedAt: null,
    ...data,
  },
})

describe('disputes from Paystack', () => {
  it('reads a new one', () => {
    expect(readDispute(message('charge.dispute.create'))).toEqual({
      id: '358950',
      reference: 'CRG-0a1b2c3d4e5f',
      amountKobo: 5800,
      status: 'awaiting-merchant-feedback',
      resolution: null,
      answerBy: '2026-12-24T18:00:00.000Z',
    })
  })
  it('takes the whole payment when no amount is given, and lives without a day', () => {
    expect(
      readDispute(message('charge.dispute.remind', { refund_amount: null, dueAt: null })),
    ).toMatchObject({ amountKobo: 580000, answerBy: null, resolution: null })
  })
  it('knows when it is over, and how it went', () => {
    expect(
      readDispute(
        message('charge.dispute.resolve', { status: 'resolved', resolution: 'declined' }),
      ),
    ).toMatchObject({ resolution: 'declined', status: 'resolved' })
    expect(
      readDispute(message('charge.dispute.resolve', { status: 'resolved', resolution: null })),
    ).toMatchObject({ resolution: 'unknown' })
  })
  it('is not over while the bank still thinks', () => {
    expect(
      readDispute(message('charge.dispute.resolve', { status: 'awaiting-bank-feedback' })),
    ).toMatchObject({ resolution: null })
  })
  it('finds the payment also when it is written next to it', () => {
    expect(
      readDispute(
        message('charge.dispute.create', { transaction: null, transaction_reference: 'CRG-1' }),
      ),
    ).toMatchObject({ reference: 'CRG-1' })
  })
  it.each([
    [null],
    [{}],
    [{ event: 'charge.success', data: {} }],
    [{ event: 'charge.dispute.create', data: { id: 1 } }],
    [{ event: 'charge.dispute.create', data: { transaction: { reference: 'CRG-1' } } }],
  ])('has nothing to say about %j', (body) => expect(readDispute(body)).toBeNull())
  it('tells our payments from those of another app on the same Paystack account', () => {
    expect(isOurs('CRG-0a1b2c')).toBe(true)
    expect(isOurs('CRB-0a1b2c')).toBe(true)
    expect(isOurs('AFG-0a1b2c')).toBe(false)
    expect(isOurs('T123456')).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { shopStage } from './shop-order'

const order = (over: Partial<Parameters<typeof shopStage>[0]>) =>
  shopStage({ status: 'PAID', fulfilment: 'delivery', ...over } as Parameters<typeof shopStage>[0])

describe('where an order stands for the shop', () => {
  it('puts every status that can come up into a group with a title', () => {
    for (const status of [
      'PAID',
      'VENDOR_REVIEW',
      'ACCEPTED',
      'PREPARING',
      'READY',
      'AWAITING_RIDER',
      'RIDER_ASSIGNED',
      'PICKED_UP_BY_RIDER',
      'EN_ROUTE',
      'ARRIVAL_DETECTED',
      'AWAITING_RECIPIENT_PROOF',
      'DELIVERED',
      'PICKUP_AWAITING_HANDOVER',
      'COMPLETED',
      'CANCELLED',
      'REFUND_PENDING',
      'PARTIALLY_REFUNDED',
      'REFUNDED',
      'DISPUTED',
      'RETURN_REQUESTED',
      'RETURN_IN_PROGRESS',
      'RETURNED_TO_VENDOR',
    ]) {
      const s = order({ status })
      expect(s.group, status).toBeTruthy()
      expect(s.title.length, status).toBeGreaterThan(2)
      expect(s.title, status).not.toMatch(/_|[A-Z]{3}/)
    }
  })
  it('asks for an answer first, then for packing', () => {
    expect(order({ status: 'PAID' }).group).toBe('new')
    expect(order({ status: 'ACCEPTED' }).group).toBe('pack')
    expect(order({ status: 'EN_ROUTE' }).group).toBe('road')
    expect(order({ status: 'COMPLETED' }).group).toBe('done')
  })
})

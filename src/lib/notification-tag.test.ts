import { describe, expect, it } from 'vitest'
import { tagFor } from './notification-tag'

describe('the colour tag on a notification', () => {
  it.each([
    ['order', 'New order', 'order'],
    ['order', 'Your order is on its way', 'order'],
    ['order', 'A rider will bring your order', 'order'],
    ['order', 'Paid in full', 'money'],
    ['order', 'You have been paid', 'money'],
    ['refund', 'Your money was sent back', 'money'],
    ['offer', 'You have store credit', 'money'],
    ['order', 'Your order was cancelled', 'problem'],
    ['order', 'Delivery cancelled', 'problem'],
    ['admin', 'Money back did not go through', 'problem'],
    ['case', 'Report update', 'problem'],
    ['return', 'Return update', 'problem'],
    ['safety', 'Somebody is guessing your password', 'problem'],
    ['offer', 'Price drop: Rice', 'offer'],
    ['review', 'A customer rated your shop', 'other'],
    ['admin', 'A shop wants to join', 'other'],
  ])('%s, %s: %s', (kind, title, tag) => {
    expect(tagFor(kind, title)).toBe(tag)
  })
})

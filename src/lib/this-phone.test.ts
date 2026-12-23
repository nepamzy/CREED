import { describe, expect, it } from 'vitest'
import { canStill } from './this-phone'

const ANDROID = 'Mozilla/5.0 (Linux; Android 11; Pixel 5) Chrome/143.0.0.0 Mobile Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Safari/604.1'
const LAPTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0 Safari/537.36'

/** Runs the text of the function the way the script at the top of the page does: with a browser around it and nothing else. */
function on(
  userAgent: string,
  phone: {
    alerts?: 'default' | 'granted' | 'denied' | 'none'
    installed?: boolean
    kept?: Record<string, string>
  } = {},
) {
  const { alerts = 'default', installed = false, kept = {} } = phone
  const Notification = { permission: alerts }
  const browser = {
    navigator: { userAgent, maxTouchPoints: 0, serviceWorker: {} },
    localStorage: { getItem: (key: string) => kept[key] ?? null },
    matchMedia: () => ({ matches: installed }),
    Notification,
    window: alerts === 'none' ? {} : { Notification, PushManager: {} },
  }
  return new Function(...Object.keys(browser), `return (${canStill.toString()})()`)(
    ...Object.values(browser),
  )
}
const tomorrow = String(Date.now() + 86_400_000)
const yesterday = String(Date.now() - 86_400_000)

describe('what can still be offered to this phone', () => {
  it('a new Android phone: both', () => expect(on(ANDROID)).toBe('alerts install'))
  it('an iPhone in Safari has no alerts before Creed is on its home screen', () =>
    expect(on(IPHONE, { alerts: 'none' })).toBe('install ios'))
  it('Creed on the home screen: only the alerts', () =>
    expect(on(ANDROID, { installed: true })).toBe('alerts'))
  it('a computer, unless its browser has said that it can', () => {
    expect(on(LAPTOP)).toBe('alerts')
    expect(on(LAPTOP, { kept: { 'creed.can-install': '1' } })).toBe('alerts install')
  })
  it('alerts are on, or the person said no: that is not asked again', () => {
    expect(on(ANDROID, { alerts: 'granted' })).toBe('install')
    expect(on(ANDROID, { alerts: 'denied' })).toBe('install')
  })
  it('allowed but not on any more, for example after the browser was tidied up', () =>
    expect(on(ANDROID, { alerts: 'granted', kept: { 'creed.alerts': 'off' } })).toBe(
      'alerts install',
    ))
  it('a card that was closed stays away for its time', () => {
    expect(on(ANDROID, { kept: { 'creed.offer.alerts': tomorrow } })).toBe('install')
    expect(on(ANDROID, { kept: { 'creed.offer.install': yesterday } })).toBe('alerts install')
  })
})

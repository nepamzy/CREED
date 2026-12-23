/** Where the browser keeps what the card "Keep Creed on your phone" has to know. */
export const OFFER_KEY = { alerts: 'creed.offer.alerts', install: 'creed.offer.install' } as const
export const ALERTS_KEY = 'creed.alerts'
export const INSTALL_KEY = 'creed.can-install'

/**
 * What can still be offered to this phone, as words: `alerts`, `install`, and `ios` for the steps on an iPhone. Only the phone knows it.
 * It runs twice: as text in a script before anything is drawn (`FirstMoment`), and again once the page is awake. So it stands alone and
 * uses nothing but the browser; a test checks that.
 */
export function canStill(): string {
  const read = (key: string) => {
    try {
      return localStorage.getItem(key)
    } catch {
      return null // a private window
    }
  }
  const closed = (offer: string) => Number(read(`creed.offer.${offer}`)) > Date.now()
  const agent = navigator.userAgent
  const ios =
    /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)
  const installed =
    matchMedia('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  const asked = 'Notification' in window ? Notification.permission : 'denied'
  const words = []
  if (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    (asked === 'default' || (asked === 'granted' && read('creed.alerts') === 'off')) &&
    !closed('alerts')
  )
    words.push('alerts')
  if (
    !installed &&
    (ios || /Android/.test(agent) || read('creed.can-install') === '1') &&
    !closed('install')
  )
    words.push('install')
  if (ios) words.push('ios')
  return words.join(' ')
}

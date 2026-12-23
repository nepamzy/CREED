/**
 * Every date and time the app shows is in Nigerian time (Africa/Lagos), whatever the server or the visitor's device
 * is set to, so the same moment reads the same on every screen, e-mail and receipt.
 */
const ZONE = 'Africa/Lagos'
const asDate = (v: string | number | Date) => (v instanceof Date ? v : new Date(v))

/** 31 Oct 2026, 9:41 am */
export const lagosDateTime = (v: string | number | Date) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(asDate(v))
    .replace(/\b(am|pm)\b/i, (m) => m.toLowerCase())

/** 31 Oct 2026 */
export const lagosDate = (v: string | number | Date) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(asDate(v))

/** 9:41 am */
export const lagosTime = (v: string | number | Date, withSeconds = false) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONE,
    hour: 'numeric',
    minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' } : {}),
    hour12: true,
  })
    .format(asDate(v))
    .replace(/\b(am|pm)\b/i, (m) => m.toLowerCase())

/**
 * The end of the day, Nigeria time (WAT, UTC+1, no daylight saving), on which `from` falls: the moment the window to report
 * a problem closes and the shop becomes payable. It matches `app_private.report_window_end` in the database.
 */
export const reportWindowEnd = (from: string | number | Date): Date => {
  const hour = 3_600_000
  const shifted = new Date(new Date(from).getTime() + hour)
  return new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() + 1) - hour,
  )
}

/** "just now", "12 min", "2 h 5 min", "3 days": how long something has been waiting. */
export function since(v: string | number | Date, now: number = Date.now()): string {
  const min = Math.max(0, Math.floor((now - asDate(v).getTime()) / 60_000))
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`
  const d = Math.floor(h / 24)
  return `${d} ${d === 1 ? 'day' : 'days'}`
}

/** Tue 16 Dec */
export const lagosDay = (v: string | number | Date) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
    .format(asDate(v))
    .replace(',', '')

/** Small wordings the shop pages share. Pure, so they can be tested. */
export const percentOff = (regular: number | null | undefined, now: number) =>
  regular && regular > now ? Math.floor(((regular - now) * 100) / regular) : 0

/** 850 m, 3.4 km, 12 km */
export const distance = (m: number) =>
  m < 950
    ? `${Math.max(50, Math.round(m / 50) * 50)} m`
    : m < 9_950
      ? `${(m / 1000).toFixed(1).replace(/\.0$/, '')} km`
      : `${Math.round(m / 1000)} km`

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** "Ends in 5 hours". Null once it is over. */
export function endsIn(iso: string | null | undefined, now = Date.now()): string | null {
  if (!iso) return null
  const minutes = Math.floor((new Date(iso).getTime() - now) / 60_000)
  if (!Number.isFinite(minutes) || minutes < 0) return null
  if (minutes < 60) return `Ends in ${plural(Math.max(1, minutes), 'minute')}`
  if (minutes < 60 * 48) return `Ends in ${plural(Math.floor(minutes / 60), 'hour')}`
  return `Ends in ${plural(Math.floor(minutes / 1440), 'day')}`
}

/** When a closed shop opens: "Opens at 8:00 am", "Opens tomorrow at 9:00 am", "Opens Monday at 8:00 am". */
export function opensAt(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return 'Closed'
  const at = new Date(iso)
  const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(d)
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(at)
    .toLowerCase()
  if (day(at) === day(now)) return `Opens at ${time}`
  if (day(at) === day(new Date(now.getTime() + 86_400_000))) return `Opens tomorrow at ${time}`
  const name = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', weekday: 'long' })
  return `Opens ${name.format(at)} at ${time}`
}

export const stars = (tenths: number) => (tenths / 10).toFixed(1)
export const CONDITIONS = { new: 'New', used: 'Used', refurbished: 'Refurbished' } as const

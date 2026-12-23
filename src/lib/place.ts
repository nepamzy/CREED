/**
 * What counts as one place on the internet. A phone on IPv6 owns a whole block of addresses (a /64) and may change inside it at every
 * try, so the block counts as one. An IPv4 address counts as it is; an IPv4 address written the IPv6 way counts as IPv4.
 */
export function placeOf(address: string): string {
  const a = address
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/%.*$/, '')
  if (!a.includes(':')) return a.slice(0, 64) || 'unknown'
  const old = a.match(/^(?:0*:)*:?(?:ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/)
  if (old) return old[1]!
  const [head = '', tail] = a.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const gap = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length)
  const all = [...left, ...Array<string>(gap).fill('0'), ...right]
  return `${all
    .slice(0, 4)
    .map((h) => (parseInt(h, 16) || 0).toString(16))
    .join(':')}::/64`
}

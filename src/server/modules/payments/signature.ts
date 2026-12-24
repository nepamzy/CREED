import { createHmac, timingSafeEqual } from 'node:crypto'

/** Paystack signs the RAW request body with HMAC-SHA512 (hex) using the secret key: `x-paystack-signature`. */
export function signBody(rawBody: string, secretKey: string): string {
  return createHmac('sha512', secretKey).update(rawBody, 'utf8').digest('hex')
}

const sameHex = (expected: string, given: string) =>
  /^[0-9a-f]{128}$/i.test(given) &&
  timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(given.toLowerCase(), 'hex'))

/** Constant-time check. Missing, malformed or wrong-length signatures are rejected. */
export const verifySignature = (rawBody: string, header: string | null, secretKey: string) =>
  header !== null && sameHex(signBody(rawBody, secretKey), header)

/** How old a message with the newer signature may be, in seconds. Paystack signs every repeat again. */
const FRESH = 300

/**
 * The newer signature, `Paystack-Signature: t=<seconds>,v1=<key>:<hex>`, made with a secret of its own (`whsec_…`). It says when the message
 * was sent, so a copy that somebody kept is worth nothing five minutes later. While a secret is being changed there are two of them.
 */
export function verifyStamped(
  rawBody: string,
  header: string,
  secret: string,
  now = Math.floor(Date.now() / 1000),
): boolean {
  const parts = header.split(',').map((p) => p.trim())
  const times = parts.filter((p) => p.startsWith('t=')).map((p) => p.slice(2))
  if (times.length !== 1 || !/^\d{1,12}$/.test(times[0]!)) return false
  if (Math.abs(now - Number(times[0])) > FRESH) return false
  const expected = signBody(`${times[0]}.${rawBody}`, secret)
  return parts
    .filter((p) => p.startsWith('v1='))
    .slice(0, 5)
    .some((p) => sameHex(expected, p.slice(p.indexOf(':') + 1)))
}

/**
 * Does this message really come from Paystack? With a webhook secret on file, a message that carries the newer signature has to pass that one.
 * The older signature is made with the full key only: a restricted key (`rk_…`) signs nothing, so it proves nothing.
 */
export function fromPaystack(
  rawBody: string,
  headers: Headers,
  keys: { secretKey: string; webhookSecret: string | null },
): boolean {
  const stamped = headers.get('paystack-signature')
  if (keys.webhookSecret && stamped) return verifyStamped(rawBody, stamped, keys.webhookSecret)
  return (
    keys.secretKey.startsWith('sk_') &&
    verifySignature(rawBody, headers.get('x-paystack-signature'), keys.secretKey)
  )
}

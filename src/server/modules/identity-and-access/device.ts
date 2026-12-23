import 'server-only'
import { createHmac, randomBytes, randomInt } from 'node:crypto'
import { cookies, headers } from 'next/headers'
import { describeDevice } from '@/lib/device-name'
import { serviceEnv } from '@/lib/env'
import { SESSION_COOKIE_OPTIONS } from '@/lib/supabase/shared'
import { clientPlace, sha256Hex } from './security'

/**
 * The phone or computer somebody is on. It carries a long random number in a cookie that no script can read; the database only keeps the
 * fingerprint of it. An account knows the phones it was opened on, and a phone it does not know has to prove more.
 */
const COOKIE = process.env.NODE_ENV === 'production' ? '__Host-creed-device' : 'creed-device'
const YEAR = 60 * 60 * 24 * 365

/** A fingerprint only this server can make. Whoever reads it in the database cannot find out what is behind it by trying everything. */
export const keyed = (what: string, text: string) =>
  createHmac('sha256', `${what}:${serviceEnv().SUPABASE_SERVICE_ROLE_KEY}`)
    .update(text)
    .digest('hex')

export type Here = {
  /** fingerprint of the internet address */
  place: string
  /** fingerprint of the phone's own number */
  device: string
  /** "Chrome on Android" */
  name: string
}

/** Who is knocking: from which address, on which phone. Gives the phone its number when it has none. */
export async function whereFrom(): Promise<Here> {
  const store = await cookies()
  const had = store.get(COOKIE)?.value ?? ''
  const number = /^[A-Za-z0-9_-]{43}$/.test(had) ? had : randomBytes(32).toString('base64url')
  try {
    store.set(COOKIE, number, { ...SESSION_COOKIE_OPTIONS, maxAge: YEAR })
  } catch {
    // a page only reads it
  }
  return {
    place: keyed('place', await clientPlace()).slice(0, 32),
    device: sha256Hex(number),
    name: describeDevice((await headers()).get('user-agent')),
  }
}

/** A code of so many digits, for an email. */
export const newCode = (digits: number) => String(randomInt(0, 10 ** digits)).padStart(digits, '0')

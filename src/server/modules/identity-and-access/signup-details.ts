import { parseBirthday } from '@/lib/birthday'
import { normalizePhone } from '@/lib/phone'

/** An answer that cannot be used: what is wrong, and which field of the form it belongs to. */
export type Refused = { ok: false; error: string; field: string }

/** A name and a phone number, as every form that asks for them checks them. */
export function parseContact(input: {
  fullName: string
  phone: string
}): { ok: true; fullName: string; phone: string } | Refused {
  const fullName = input.fullName.replace(/\s+/g, ' ').trim()
  if (fullName.length < 2 || fullName.length > 80 || !/\p{L}/u.test(fullName))
    return { ok: false, field: 'fullName', error: 'Enter your name.' }
  const phone = normalizePhone(input.phone)
  if (!phone)
    return {
      ok: false,
      field: 'phone',
      error: 'Enter a Nigerian phone number, for example 0803 123 4567.',
    }
  return { ok: true, fullName, phone }
}

/** What everybody gives when they open an account: a name, a birthday and a phone number. Nothing else about the person is asked. */
export function parsePerson(input: {
  fullName: string
  phone: string
  birthday: { day: string; month: string; year: string }
}): { ok: true; fullName: string; phone: string; birthday: string } | Refused {
  const contact = parseContact(input)
  if (!contact.ok && contact.field === 'fullName') return contact
  const born = parseBirthday(input.birthday)
  if (!born.ok) return { ok: false, field: 'birthday', error: born.error }
  return contact.ok ? { ...contact, birthday: born.birthday } : contact
}

/** Passwords that people try first when they guess someone else's. */
const COMMON = /^(?:password|passw0rd|qwerty|abc|iloveyou|welcome|nigeria|kaduna|creed)\d*$/i

/** Null when the password may be used, otherwise what to change. */
export function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'Use at least 8 characters.'
  if (password.length > 72) return 'Use 72 characters or fewer.'
  if (!/\p{L}/u.test(password)) return 'Add at least one letter.'
  if (!/\d/.test(password)) return 'Add at least one number.'
  if (COMMON.test(password) || /^(.)\1+$/.test(password))
    return 'That one is easy to guess. Try another.'
  return null
}

/** The friend's code from an invitation link, as the database keeps it, or null when it cannot be one. */
export function parseFriendCode(raw: string): string | null {
  const code = raw.trim().toUpperCase()
  return /^[A-Z0-9]{4,16}$/.test(code) ? code : null
}

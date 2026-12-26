import { parseBirthday } from '@/lib/birthday'
import { contactIn, soundsLikeCreed } from '@/lib/contact-in-text'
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
  // shops and riders see this name: "Creed Support" could ask them for codes
  if (contactIn(fullName) || soundsLikeCreed(fullName))
    return { ok: false, field: 'fullName', error: 'Enter your own name, and nothing else.' }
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

/** Passwords that people try first when they guess someone else's: one or two of these words, with numbers or signs around them. */
const WORDS =
  `password passwort passw0rd pass word qwerty qwertyuiop asdf asdfgh zxcvbn abc abcd abcde admin administrator letmein welcome
  hello test testing user guest login secret master access money naira dollar love mylove iloveyou loveyou lover baby babygirl mummy mum
  mama daddy dad family friend friends sister brother happy sunshine princess prince king queen angel flower monkey dragon superman
  batman pokemon football soccer computer internet samsung iphone nokia android google facebook whatsapp instagram tiktok shop market
  creed kaduna nigeria naija lagos abuja kano zaria jos hausa yoruba igbo arewa zobo suya jollof god godisgood godislove jesus
  jesuschrist jesusislord jesusloves christ lord amen allah allahuakbar bismillah alhamdulillah inshallah islam muslim christian
  muhammad mohammed muhammed mohammad ahmad ahmed ibrahim abubakar abdullahi usman umar yusuf musa sani aliyu suleiman fatima aisha
  zainab maryam khadija hauwa amina halima emmanuel samuel david daniel michael john joseph joshua gabriel peter paul james blessing
  blessed grace mercy favour favor faith victory victor peace joy joyful precious success goodluck gift miracle destiny divine glory
  wisdom chelsea arsenal manchester united manutd manu mancity liverpool barcelona barca realmadrid madrid juventus ronaldo messi neymar
  cr7 davido wizkid burnaboy olamide`
    .split(/\s+/)
    .sort((a, b) => b.length - a.length)
const COMMON = new RegExp(`^[\\d\\W_]*(?:(?:${WORDS.join('|')})[\\d\\W_]*){1,3}$`, 'i')
/** 12345678a, a1234567, 87654321x, 1111111a */
const ROW = /^\D{0,2}(?:0?1234567?8?9?0?|0?9?8?7654321|(\d)\1{4,}|(\d{2,4})\2+)\D{0,2}$/

/** What a stranger could know about the person. */
export type About = { name?: string; email?: string; phone?: string; birthday?: string }
function aboutThem(password: string, about: About): boolean {
  const p = password.toLowerCase()
  const only = p.replace(/[^\p{L}]/gu, '')
  const names = [
    ...(about.name ?? '').split(/\s+/),
    ...(about.email ?? '').split('@')[0]!.split(/[^\p{L}]+/u),
  ]
    .map((n) => n.toLowerCase())
    .filter((n) => n.length >= 3)
  // the name is all there is to it, apart from numbers: Amina1998, amina.isa12
  if (
    only &&
    names.some((n) => only.startsWith(n) && names.some((m) => only === n || only === n + m))
  )
    return true
  const digits = p.replace(/\D/g, '')
  const phone = (about.phone ?? '').replace(/\D/g, '').slice(-7)
  if (phone.length === 7 && digits.includes(phone)) return true
  const [y, m, d] = (about.birthday ?? '').split('-')
  return Boolean(
    d && [`${d}${m}${y}`, `${m}${d}${y}`, `${y}${m}${d}`].some((x) => digits.includes(x)),
  )
}

/**
 * A password made of the person's own name, phone number or birthday is warned about and still taken: it is their account, and some will
 * insist. Null when there is nothing to say.
 */
export function passwordWarning(password: string, about: About): string | null {
  return password.length >= 8 && aboutThem(password, about)
    ? 'This has your name, phone number or birthday in it, so it is easier to guess. You can still use it.'
    : null
}

/** Null when the password may be used, otherwise what to change. */
export function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'Use at least 8 characters.'
  if (password.length > 72) return 'Use 72 characters or fewer.'
  if (!/\p{L}/u.test(password)) return 'Add at least one letter.'
  if (!/\d/.test(password)) return 'Add at least one number.'
  if (COMMON.test(password) || ROW.test(password))
    return 'That one is easy to guess. Try three words that do not belong together, and a number.'
  return null
}

/** The friend's code from an invitation link, as the database keeps it, or null when it cannot be one. */
export function parseFriendCode(raw: string): string | null {
  const code = raw.trim().toUpperCase()
  return /^[A-Z0-9]{4,16}$/.test(code) ? code : null
}

const DIGITS = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'
const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
const LINK = /https?:|www\.|\bwa\.me|\bt\.me\/|\bbit\.ly/
const HANDLE = /@[a-z][a-z0-9_.]{2,}|[a-z0-9]@[a-z0-9-]+\.[a-z]/
const SITE =
  /[a-z0-9-]{3,}\.(com|net|org|ng|africa|xyz)(?![a-z0-9])|[a-z][a-z0-9-]{3,}\.(shop|store|site|online|link)(?![a-z0-9])/
const PAY =
  /opay|palm ?pay|monie ?point|kuda|access|gtb|zenith|\buba\b|fidelity|fcmb|sterling|wema|polaris|first ?bank|union ?bank|jaiz|taj ?bank|acct|account|transfer|whats ?app|\bcall\b|phone|contact|text me|\bdm\b/

/**
 * Does a text send people away from Creed: a phone number, a link, an email address, a handle or a bank account? Whoever pays outside
 * Creed gets no money back, and that is what scammers want. The database asks the same (`app_private.contact_in`) and has the last word;
 * this one is here so that a form can say it before anything is sent.
 */
export function contactIn(text: string): boolean {
  let t = text
    .normalize('NFKC')
    .replace(/[٠-٩۰-۹]/g, (d) => String(DIGITS.indexOf(d) % 10))
    .replace(/[\u200B-\u200F\u2060\uFEFF]/g, '')
    .toLowerCase()
  if (LINK.test(t) || HANDLE.test(t) || SITE.test(t)) return true
  NUMBERS.forEach((word, n) => (t = t.replace(new RegExp(`\\b${word}\\b`, 'g'), String(n))))
  t = t.replace(/o(?=\d)|(?<=\d)o/g, '0').replace(/(?<=\d)[\s.,()_/*|-]+(?=\d)/g, '')
  if (/(?<!\d)(0|2340?)[789][01]\d{8}(?!\d)/.test(t)) return true
  return /(?<!\d)\d{10}(?!\d)/.test(t) && PAY.test(t)
}

const LIKE =
  /\bcre+ds?\b|\bpay ?stack\b|customer ?(care|service|support)|help ?desk|\badmin(istrator)?\b/
const LETTERS: Record<string, string> = {
  0: 'o',
  1: 'i',
  3: 'e',
  4: 'a',
  5: 's',
  7: 't',
  '@': 'a',
  $: 's',
}
/** Nobody but Creed speaks as Creed: a shop called "Creed Support" could ask people for codes. */
export const soundsLikeCreed = (name: string) =>
  LIKE.test(name.toLowerCase().replace(/[013457@$]/g, (c) => LETTERS[c]!))

export const NO_CONTACTS =
  'Leave out phone numbers, links, email addresses and bank accounts. Customers order and pay on Creed, so nobody can trick them.'
export const NOT_CREED =
  'Choose a name without “Creed”, “Paystack” or words like “customer care”, so that nobody takes your shop for us.'

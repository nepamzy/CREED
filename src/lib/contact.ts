/**
 * How people reach Creed. One place, so the contact page, footer and help pages always agree. Every value comes from the settings of
 * the server (see .env.example); a channel that is not set is simply not shown, so nobody is ever sent to a number that is not ours.
 */
const value = (name: string) => (process.env[name] ?? '').trim()

/** WhatsApp number the way wa.me wants it: country code first, digits only (2348012345678). */
export function whatsappNumber(): string | null {
  const digits = value('SUPPORT_WHATSAPP').replace(/\D/g, '')
  if (/^0\d{10}$/.test(digits)) return `234${digits.slice(1)}`
  return /^\d{10,15}$/.test(digits) ? digits : null
}

export function whatsappUrl(message = 'Hello Creed, I need help with '): string | null {
  const n = whatsappNumber()
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(message)}` : null
}

/** "0801 234 5678", the way people here read a number. */
export function whatsappDisplay(): string | null {
  const n = whatsappNumber()
  if (!n) return null
  const local = n.startsWith('234') ? `0${n.slice(3)}` : `+${n}`
  return local.length === 11 ? `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}` : local
}

export function whatsappChannelUrl(): string | null {
  const v = value('WHATSAPP_CHANNEL_URL')
  return /^https:\/\/(www\.)?whatsapp\.com\/channel\/[A-Za-z0-9]+$/.test(v) ? v : null
}

export function supportEmail(): string | null {
  const v = value('SUPPORT_EMAIL')
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null
}

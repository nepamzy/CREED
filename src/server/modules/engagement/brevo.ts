import 'server-only'

const LIVE = 'https://api.brevo.com/v3/smtp/email'

/**
 * Where emails are handed over. On a developer's machine BREVO_API_URL may name the local mail catcher
 * (scripts/mail-sink.mjs), so every email can be read without sending anything. Any other address is ignored.
 */
export function brevoUrl(env: Record<string, string | undefined> = process.env): string {
  const own = (env.BREVO_API_URL ?? '').trim()
  return /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}\/[\w/-]*$/.test(own) ? own : LIVE
}

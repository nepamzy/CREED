import { serverEnv } from '@/lib/env'

export const dynamic = 'force-dynamic'

/** Where somebody who finds a hole can tell us, in the form that people who look for holes know (RFC 9116). */
export function GET() {
  const site = serverEnv().SITE_URL
  const mail = process.env.SUPPORT_EMAIL
  const until = new Date(Date.now() + 180 * 86_400_000)
  until.setUTCHours(0, 0, 0, 0)
  const lines = [
    `Contact: ${site}/contact`,
    ...(mail ? [`Contact: mailto:${mail}`] : []),
    `Expires: ${until.toISOString()}`,
    'Preferred-Languages: en',
    `Canonical: ${site}/.well-known/security.txt`,
  ]
  return new Response(lines.join('\n') + '\n', {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=86400',
    },
  })
}

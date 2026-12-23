import 'server-only'
import { timingSafeEqual } from 'node:crypto'

const same = (given: string, secret: string) => {
  const a = Buffer.from(given)
  const b = Buffer.from(secret)
  return secret.length >= 16 && a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Who may start a job: whoever sends JOBS_SECRET (the timer in the database) or CRON_SECRET (the scheduler of Vercel sends it by
 * itself when it is set) as `Authorization: Bearer …`. As long as CRON_SECRET is not set, a call that says it is "vercel-cron" is
 * let in as well: a job only does work that is already due, takes no input, and repeating it changes nothing.
 */
export function jobAuthorized(req: Request): boolean {
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  const cron = process.env.CRON_SECRET ?? ''
  if (same(given, process.env.JOBS_SECRET ?? '') || same(given, cron)) return true
  return (
    !cron && req.method === 'GET' && /^vercel-cron\//i.test(req.headers.get('user-agent') ?? '')
  )
}

import 'server-only'
import { timingSafeEqual } from 'node:crypto'

const same = (given: string, secret: string) => {
  const a = Buffer.from(given)
  const b = Buffer.from(secret)
  return secret.length >= 16 && a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Who may start a job: whoever sends JOBS_SECRET (the timer in the database) or CRON_SECRET (the scheduler of Vercel sends it by
 * itself when it is set) as `Authorization: Bearer …`. Nobody else, whatever they say they are.
 */
export function jobAuthorized(req: Request): boolean {
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  return same(given, process.env.JOBS_SECRET ?? '') || same(given, process.env.CRON_SECRET ?? '')
}

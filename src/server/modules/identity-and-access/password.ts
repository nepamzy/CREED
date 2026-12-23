import 'server-only'
import { createHash } from 'node:crypto'
import { appEnv } from '@/lib/env'
import { passwordProblem, type About } from './signup-details'

/**
 * Is this password on the lists of stolen ones that thieves try first? Asked at haveibeenpwned.com, which only hears the first five of the
 * forty characters of its fingerprint and answers with hundreds of possible endings: it never learns the password, nor who asks.
 * No answer in time means "not known", so nobody is kept out by it.
 */
export async function passwordWasStolen(
  password: string,
  ask: typeof fetch = fetch,
): Promise<boolean> {
  const print = createHash('sha1').update(password).digest('hex').toUpperCase()
  try {
    const r = await ask(`https://api.pwnedpasswords.com/range/${print.slice(0, 5)}`, {
      headers: { 'Add-Padding': 'true', 'User-Agent': 'password-check' },
      signal: AbortSignal.timeout(1500),
      cache: 'no-store',
    })
    if (!r.ok) return false
    const rest = print.slice(5)
    return (await r.text())
      .split('\n')
      .some((line) => line.startsWith(`${rest}:`) && Number(line.split(':')[1]) > 0)
  } catch {
    return false
  }
}

/** Null when this person may use this password, otherwise what to change. */
export async function passwordRefused(password: string, about?: About): Promise<string | null> {
  const weak = passwordProblem(password, about)
  if (weak) return weak
  if (appEnv() === 'production' && (await passwordWasStolen(password)))
    return 'This password is on a list of stolen ones. Choose another.'
  return null
}

import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { passwordRefused, passwordWasStolen } from './password'

const PASSWORD = 'zobo-Two-9-Nights'
const print = createHash('sha1').update(PASSWORD).digest('hex').toUpperCase()
const answers = (text: string, status = 200) =>
  vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(text, { status }))

describe('passwords that thieves already have', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('is found on the list, and the list never hears the password', async () => {
    const ask = answers(`0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n${print.slice(5)}:42\r\n`)
    expect(await passwordWasStolen(PASSWORD, ask)).toBe(true)
    const [url, init] = ask.mock.calls[0]!
    expect(String(url)).toBe(`https://api.pwnedpasswords.com/range/${print.slice(0, 5)}`)
    // five of forty characters is all that leaves the house, whichever way
    const sent = JSON.stringify([url, init])
    expect(sent).not.toContain(PASSWORD)
    expect(sent).not.toContain(print.slice(0, 6))
    expect(sent.toLowerCase()).not.toContain('creed')
  })

  it('does not fall for the made-up lines that hide what was asked', async () => {
    // the list pads its answer with endings that were seen zero times
    expect(await passwordWasStolen(PASSWORD, answers(`${print.slice(5)}:0\r\n`))).toBe(false)
    expect(
      await passwordWasStolen(PASSWORD, answers('0018A45C4D1DEF81644B54AB7F969B88D65:3')),
    ).toBe(false)
  })

  it('keeps nobody out when the list does not answer', async () => {
    expect(await passwordWasStolen(PASSWORD, answers('busy', 503))).toBe(false)
    expect(
      await passwordWasStolen(PASSWORD, async () => {
        throw new Error('no line')
      }),
    ).toBe(false)
  })

  it('is asked on the real app only, and after the simple rules', async () => {
    const ask = answers(`${print.slice(5)}:42`)
    vi.stubGlobal('fetch', ask)
    try {
      vi.stubEnv('APP_ENV', 'local')
      expect(await passwordRefused(PASSWORD)).toBeNull()
      vi.stubEnv('APP_ENV', 'production')
      expect(await passwordRefused('short')).toMatch(/./)
      expect(ask).not.toHaveBeenCalled()
      expect(await passwordRefused(PASSWORD)).toBe(
        'This password is on a list of stolen ones. Choose another.',
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

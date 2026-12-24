'use client'
import { useEffect, useRef, useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { OtpCode } from '@/components/ui/otp-code'
import { Sheet } from '@/components/ui/sheet'
import { codeAgainAction } from '@/server/modules/identity-and-access/actions'
import { FormNote } from './form-note'

const ASK = 'creed:code-again'
/** Asks for a fresh authenticator code and then does `then`. Without a `<CodeAgain>` on the page nothing happens. */
export const askForCode = (then: () => void) =>
  window.dispatchEvent(new CustomEvent(ASK, { detail: then }))

/**
 * When an action answers that the authenticator code is too old, this asks for a new one and sends the same thing once more. `again` is called
 * at most once for each answer.
 */
export function useCodeAgain(state: { again?: 'code' }, again: () => void) {
  const latest = useRef(again)
  useEffect(() => {
    latest.current = again
  })
  useEffect(() => {
    if (state.again === 'code') askForCode(() => latest.current())
  }, [state])
}

/** The question itself. One for a whole page: it opens over whatever is there. */
export function CodeAgain() {
  const [then, setThen] = useState<{ go: () => void } | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string>()
  const [pending, start] = useTransition()
  useEffect(() => {
    const ask = (e: Event) => {
      setCode('')
      setError(undefined)
      setThen({ go: (e as CustomEvent<() => void>).detail })
    }
    window.addEventListener(ASK, ask)
    return () => window.removeEventListener(ASK, ask)
  }, [])
  const send = (typed: string) =>
    start(async () => {
      const r = await codeAgainAction(typed)
      if (!r.ok) {
        setCode('')
        setError(r.error ?? 'That code is not correct.')
        return
      }
      const next = then
      setThen(null)
      next?.go()
    })
  return (
    <Sheet open={then !== null} title="Is it still you?" onClose={() => setThen(null)}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          // the last digit sends the form by itself, before React has put it into `code`
          send(String(new FormData(e.currentTarget).get('freshCode') ?? ''))
        }}
      >
        <p className="text-muted">
          Money, roles and settings need a fresh code. Open your authenticator app and type the six
          numbers for Creed. Then this goes on by itself.
        </p>
        <FormNote error={error} />
        <OtpCode
          name="freshCode"
          label="Code from your authenticator app"
          value={code}
          onChange={setCode}
          length={6}
          status={pending ? 'checking' : error && !code ? 'bad' : 'idle'}
          onComplete={(f) => f?.requestSubmit()}
          autoFocus
        />
        <Button type="submit" size="lg" className="w-full" disabled={pending || code.length < 6}>
          {pending ? 'Checking…' : 'Go on'}
        </Button>
      </form>
    </Sheet>
  )
}

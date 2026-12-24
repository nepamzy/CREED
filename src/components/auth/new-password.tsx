'use client'
import { useEffect, useRef, useState } from 'react'
import { PasswordInput } from '@/components/ui/password-input'
import { parseBirthday } from '@/lib/birthday'
import { passwordWarning } from '@/server/modules/identity-and-access/signup-details'

/** The password of a new account. It says when the person's own details are in it, and never stands in the way. */
export function NewPassword({ error }: { error?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [warning, setWarning] = useState<string | null>(null)
  useEffect(() => {
    const form = box.current?.closest('form')
    if (!form) return
    const look = () => {
      const fd = new FormData(form)
      const of = (name: string) => String(fd.get(name) ?? '')
      const born = parseBirthday({
        day: of('birthDay'),
        month: of('birthMonth'),
        year: of('birthYear'),
      })
      setWarning(
        passwordWarning(of('password'), {
          name: of('fullName'),
          email: of('email'),
          phone: of('phone'),
          birthday: born.ok ? born.birthday : undefined,
        }),
      )
    }
    look()
    form.addEventListener('input', look)
    form.addEventListener('change', look)
    return () => {
      form.removeEventListener('input', look)
      form.removeEventListener('change', look)
    }
  }, [])
  return (
    <div ref={box}>
      <PasswordInput
        name="password"
        autoComplete="new-password"
        required
        hint="At least 8 characters, with a letter and a number."
        error={error}
      />
      <p role="status" className="text-sm font-semibold text-warning-700 not-empty:mt-1.5">
        {warning}
      </p>
    </div>
  )
}

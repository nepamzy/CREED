'use client'
import { useEffect, useRef } from 'react'

/** What happened after a form was sent. An error is brought into view, because long forms end far below it. */
export function FormNote({ error, message }: { error?: string; message?: string }) {
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (error) ref.current?.scrollIntoView({ block: 'center' })
  }, [error])
  if (error)
    return (
      <p
        ref={ref}
        role="alert"
        className="rounded-2xl bg-danger-50 px-4 py-3 font-semibold text-danger-700"
      >
        {error}
      </p>
    )
  if (message)
    return (
      <p
        role="status"
        className="rounded-2xl bg-success-50 px-4 py-3 font-semibold text-success-700"
      >
        {message}
      </p>
    )
  return null
}

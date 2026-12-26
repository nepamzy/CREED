'use client'
import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { formWaits } from '@/components/forms/use-form'
import { onPulse } from '@/lib/pulse'

/** Times on a page ("ready in 20 minutes") are brought up to date even when nothing happened. */
const ANYWAY = 3 * 60_000

/**
 * Keeps a page up to date: asks every few seconds whether anything on it changed (`stamp` is what it was drawn with) and reads it again
 * only then. What the person is doing on it (open forms, drawn signatures) stays, and nothing is read while a form waits for its answer.
 */
export function AutoRefresh({
  page,
  id,
  stamp,
  everySeconds = 15,
}: {
  page: 'order' | 'shop' | 'rider'
  id?: string
  stamp: string | null
  everySeconds?: number
}) {
  const router = useRouter()
  const drawn = useRef(stamp)
  useEffect(() => {
    drawn.current = stamp
  }, [stamp])
  useEffect(() => {
    let last = Date.now()
    return onPulse({
      everySeconds,
      page: { name: page, id },
      hear: (p) => {
        const same = (p.page ?? null) === drawn.current
        if ((same && Date.now() - last < ANYWAY) || formWaits()) return
        last = Date.now()
        router.refresh()
      },
    })
  }, [router, page, id, everySeconds])
  return null
}

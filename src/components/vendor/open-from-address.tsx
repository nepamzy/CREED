'use client'
import { useEffect } from 'react'
import { useCameLater } from '@/lib/use-came-later'

/** Opens the part of the page that the address names, like /vendor/profile#hours. */
export function OpenFromAddress() {
  const cameLater = useCameLater()
  useEffect(() => {
    const open = (e?: Event) => {
      const el = location.hash.length > 1 && document.getElementById(location.hash.slice(1))
      if (!(el instanceof HTMLDetailsElement)) return
      el.open = true
      // a page that has just been opened is at this part already: browsers do that themselves
      if (e || cameLater) el.scrollIntoView({ block: 'start' })
    }
    open()
    addEventListener('hashchange', open)
    return () => removeEventListener('hashchange', open)
  }, [cameLater])
  return null
}

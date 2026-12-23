'use client'
import { useEffect } from 'react'

/** Opens the part of the page that the address names, like /vendor/profile#hours. */
export function OpenFromAddress() {
  useEffect(() => {
    const open = () => {
      const el = location.hash.length > 1 && document.getElementById(location.hash.slice(1))
      if (!(el instanceof HTMLDetailsElement)) return
      el.open = true
      el.scrollIntoView({ block: 'start' })
    }
    open()
    addEventListener('hashchange', open)
    return () => removeEventListener('hashchange', open)
  }, [])
  return null
}

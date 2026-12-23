'use client'
import { useLayoutEffect } from 'react'

declare global {
  interface Window {
    creedEarly?: { tap: HTMLButtonElement | null; at: number; stop: () => void }
  }
}

/** The page is awake: do the tap that came too early. See `FirstMoment`. */
export function DoEarlyTap() {
  useLayoutEffect(() => {
    const early = window.creedEarly
    early?.stop()
    // Half a minute covers a slow line. After that the phone was put away, and nobody expects it any more
    if (!early?.tap || Date.now() - early.at > 30_000) return
    // A touch can be what wakes the page, and React passes that one on itself. On the same button it would count twice
    const touched = window.event?.target
    if (touched instanceof Node && early.tap.contains(touched)) return
    const id = setTimeout(() => {
      if (early.tap?.isConnected) early.tap.click()
      early.tap = null
    })
    return () => clearTimeout(id)
  }, [])
  return null
}

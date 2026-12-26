'use client'
import { useEffect } from 'react'
import { onPulse } from '@/lib/pulse'
import { readMuted } from '@/lib/sound-pref'

const LAST_KEY = 'creed.sound.last'

function lastPlayed(): string | null {
  try {
    return localStorage.getItem(LAST_KEY)
  } catch {
    return null
  }
}
function remember(id: string) {
  try {
    localStorage.setItem(LAST_KEY, id)
  } catch {
    /* ignore */
  }
}

/**
 * Plays /sounds/notification.wav once for each new notification while the app is open (same sound for every role).
 * Browsers only allow sound after the person has touched the page, so the first touch "unlocks" it and play() errors
 * are swallowed. Each notification id plays at most once per device (shared across tabs through local storage), whether
 * it arrives by push message or by asking the server. Muted devices stay silent.
 */
export function NotificationSound({
  signedIn,
  newest,
  everySeconds,
}: {
  signedIn: boolean
  /** The newest unread message when the page was drawn: it waited already, so it makes no sound. */
  newest: string | null
  everySeconds: number
}) {
  useEffect(() => {
    if (!signedIn) return
    if (newest) remember(newest)
    let unlocked = false
    let audio: HTMLAudioElement | null = null

    const get = () => {
      if (!audio) {
        audio = new Audio('/sounds/notification.wav')
        audio.preload = 'auto'
      }
      return audio
    }
    const unlock = () => {
      unlocked = true
      get()
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
    window.addEventListener('pointerdown', unlock, { once: false })
    window.addEventListener('keydown', unlock, { once: false })

    const ring = (id: string | null) => {
      if (id) {
        if (lastPlayed() === id) return // already played here (or in another tab)
        remember(id)
      }
      if (!unlocked || readMuted()) return
      const a = get()
      a.currentTime = 0
      a.play().catch(() => undefined)
    }

    const onMessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; id?: string | null } | null
      if (d?.type === 'creed-notification') ring(typeof d.id === 'string' ? d.id : null)
    }
    if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', onMessage)

    const stop = onPulse({ everySeconds, hear: (p) => p.bell && ring(p.bell) })

    return () => {
      stop()
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      if ('serviceWorker' in navigator)
        navigator.serviceWorker.removeEventListener('message', onMessage)
    }
  }, [signedIn, newest, everySeconds])
  return null
}

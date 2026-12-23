'use client'
import { useEffect, useRef } from 'react'

/** The answer of /api/pulse: the newest unread message and a stamp of what the open page shows. */
export type Pulse = { signedIn: boolean; bell?: string | null; page?: string | null }
type Watch = {
  everySeconds: number
  page?: { name: 'order' | 'shop' | 'rider'; id?: string }
  hear: (p: Pulse) => void
}

const LONGEST = 5 * 60_000
/** A little earlier or later each time, so that thousands of phones never ask in the same moment. */
const roughly = (ms: number) => ms * (0.9 + Math.random() * 0.2)
const seen = () => document.visibilityState === 'visible'

/**
 * Does something again and again while the page is on the screen: every so many seconds, at once when the person comes back to it, and
 * more and more seldom while it fails (offline, or the server has too much to do).
 */
export function repeat(work: () => Promise<unknown>, everySeconds: () => number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let last = Date.now()
  let fails = 0
  let busy = false
  let over = false
  const plan = () => {
    clearTimeout(timer)
    if (over || busy || !seen()) return
    const wait = Math.min(everySeconds() * 1000 * 2 ** fails, LONGEST)
    timer = setTimeout(go, Math.max(0, last + roughly(wait) - Date.now()))
  }
  const go = async () => {
    if (busy || over) return
    busy = true
    last = Date.now()
    try {
      await work()
      fails = 0
    } catch {
      fails = Math.min(fails + 1, 6)
    }
    busy = false
    plan()
  }
  document.addEventListener('visibilitychange', plan)
  plan()
  return {
    now: () => void go(),
    plan,
    stop: () => {
      over = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', plan)
    },
  }
}

const watches = new Set<Watch>()
let heart: ReturnType<typeof repeat> | null = null

async function ask() {
  const page = [...watches].find((w) => w.page)?.page
  const about = page ? `?page=${page.name}${page.id ? `&id=${page.id}` : ''}` : ''
  const r = await fetch(`/api/pulse${about}`, { cache: 'no-store' })
  if (!r.ok) throw new Error(String(r.status))
  const p = (await r.json()) as Pulse
  if (!p.signedIn) {
    heart?.stop() // nothing more to ask until the next page load
    heart = null
  }
  for (const w of [...watches]) w.hear(p)
}

/** The bell and the page listen to the same question, so an open page asks once and not twice. */
export function onPulse(w: Watch) {
  watches.add(w)
  heart ??= repeat(ask, () => Math.min(...[...watches].map((x) => x.everySeconds)))
  heart.plan()
  return () => {
    watches.delete(w)
    if (watches.size > 0) return
    heart?.stop()
    heart = null
  }
}

/** For the live maps: reads at once, then every so many seconds while the page is on the screen. */
export function usePoll(read: () => Promise<unknown>, everySeconds: number, on = true) {
  const latest = useRef(read)
  useEffect(() => {
    latest.current = read
  })
  useEffect(() => {
    if (!on) return
    const r = repeat(
      () => latest.current(),
      () => everySeconds,
    )
    r.now()
    return r.stop
  }, [everySeconds, on])
}

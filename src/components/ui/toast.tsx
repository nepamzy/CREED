'use client'
import Link from '@/components/ui/link'
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { cn } from './cn'
import { Icon } from './icons'

type Tone = 'success' | 'error' | 'info'
type Action = { href: string; label: string }
type Toast = { id: number; message: string; tone: Tone; action?: Action }
const Ctx = createContext<(message: string, tone?: Tone, action?: Action) => void>(() => undefined)
export const useToast = () => useContext(Ctx)

/** Short answers to something the person just did. Never the only place for something important. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([])
  const push = useCallback((message: string, tone: Tone = 'info', action?: Action) => {
    const id = Date.now() + Math.random()
    // the newest answer replaces the one before it: a stack of them hides the page on a phone
    setItems([{ id, message, tone, action }])
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), tone === 'error' ? 7000 : 4500)
  }, [])
  const close = (id: number) => setItems((x) => x.filter((t) => t.id !== id))
  return (
    <Ctx.Provider value={push}>
      {children}
      <div
        aria-live="polite"
        role="status"
        className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex flex-col items-center px-4 md:bottom-8"
      >
        {items.map((t) => (
          <div
            key={t.id}
            className="on-dark pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-2xl bg-ink py-2 pl-4 pr-2 text-white shadow-[var(--shadow-pop)]"
          >
            <Icon
              name={t.tone === 'error' ? 'alert' : 'check-circle'}
              className={cn('shrink-0', t.tone === 'error' ? 'text-star' : 'text-cuke-400')}
            />
            <p className="flex-1 py-1.5 text-[0.95rem] font-semibold leading-snug">{t.message}</p>
            {t.action ? (
              <Link
                href={t.action.href}
                onClick={() => close(t.id)}
                className="touch-target inline-flex items-center rounded-xl px-3 font-bold text-cuke-400 hover:bg-white/10"
              >
                {t.action.label}
              </Link>
            ) : (
              <button
                type="button"
                aria-label="Close"
                onClick={() => close(t.id)}
                className="touch-target grid place-items-center rounded-xl hover:bg-white/10"
              >
                <Icon name="close" size={18} />
              </button>
            )}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  )
}

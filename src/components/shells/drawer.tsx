'use client'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/ui/icons'
import { SidebarNav } from './nav-links'
import type { NavItem } from './nav-config'
import { Logo } from '@/components/ui/logo'
import { SHELL_THEMES, type ShellTheme } from './theme'

/** Phone navigation drawer: a native <dialog> (focus trap, Escape, inert page) opened from the header menu button. */
export function MobileDrawer({
  items,
  theme,
  name,
}: {
  items: NavItem[]
  theme: ShellTheme
  name: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])
  const t = SHELL_THEMES[theme]
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open menu"
        aria-haspopup="dialog"
        className="touch-target -ml-2 grid place-items-center rounded-full hover:bg-surface md:hidden"
      >
        <Icon name="menu" size={24} />
      </button>
      <dialog
        ref={ref}
        onClose={() => setOpen(false)}
        onClick={(e) => e.target === ref.current && setOpen(false)}
        aria-label={`${name} menu`}
        data-menu-scroll
        className={`on-dark m-0 h-dvh max-h-none w-[min(20rem,86vw)] max-w-none overflow-y-auto p-4 ${t.aside}`}
      >
        <div className="mb-4 flex items-center justify-between">
          <Logo tone="light" className="self-start" />
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close menu"
            className="touch-target grid place-items-center rounded-full text-white hover:bg-white/10"
          >
            <Icon name="close" size={22} />
          </button>
        </div>
        <p className={`mb-4 px-3 text-sm font-semibold ${t.label}`}>{name}</p>
        <SidebarNav items={items} theme={theme} onNavigate={() => setOpen(false)} />
      </dialog>
    </>
  )
}

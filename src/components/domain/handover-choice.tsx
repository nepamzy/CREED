'use client'
import { useState, type ReactNode } from 'react'
import { cn } from '@/components/ui/cn'
import { Icon, type IconName } from '@/components/ui/icons'

/** Two ways to say "I have it": sign on the other person's phone, or let one phone scan the other. */
export function HandoverChoice({ sign, children }: { sign: ReactNode; children: ReactNode }) {
  const [mode, setMode] = useState<'sign' | 'qr'>('sign')
  const tab = (id: typeof mode, icon: IconName, label: string) => (
    <button
      type="button"
      role="tab"
      id={`handover-${id}`}
      aria-selected={mode === id}
      aria-controls={`handover-${id}-panel`}
      onClick={() => setMode(id)}
      className={cn(
        'flex min-h-13 flex-1 items-center justify-center gap-2 rounded-[0.8rem] px-3 font-bold',
        mode === id ? 'bg-white text-brand-700 shadow-[0_1px_4px_rgb(42_15_28/0.14)]' : 'text-ink',
      )}
    >
      <Icon name={icon} size={20} /> {label}
    </button>
  )
  return (
    <div>
      <div
        role="tablist"
        aria-label="How do you confirm?"
        className="flex gap-1 rounded-2xl bg-neutral-100 p-1"
      >
        {tab('sign', 'pen', 'Sign')}
        {tab('qr', 'camera', 'Scan a code')}
      </div>
      <div
        role="tabpanel"
        id={`handover-${mode}-panel`}
        aria-labelledby={`handover-${mode}`}
        className="pt-4"
      >
        {mode === 'sign' ? sign : children}
      </div>
    </div>
  )
}

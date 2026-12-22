'use client'
import { useId } from 'react'

/** A value picked by dragging. The value is written out next to the label, so nobody has to guess it from the handle. */
export function Slider({
  label,
  shown,
  value,
  min = 0,
  max,
  onChange,
}: {
  label: string
  /** The value in words, for example "₦8,000". */
  shown: string
  value: number
  min?: number
  max: number
  onChange: (v: number) => void
}) {
  const id = useId()
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id} className="nums font-bold">
          {shown}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        value={value}
        aria-valuetext={shown}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1 h-8 w-full cursor-pointer accent-[var(--color-brand-700)]"
      />
    </div>
  )
}

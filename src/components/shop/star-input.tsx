'use client'
import { useState } from 'react'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'

const WORDS = ['', 'Bad', 'Not good', 'Okay', 'Good', 'Very good']

/** Five stars to tap. Works with the keyboard like any set of choices. */
export function StarInput({ name = 'rating' }: { name?: string }) {
  const [value, setValue] = useState(0)
  return (
    <fieldset data-field={name}>
      <legend className="sr-only">How was it?</legend>
      <div className="flex items-center gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <label
            key={n}
            className="relative grid size-12 cursor-pointer place-items-center rounded-xl has-focus-visible:outline has-focus-visible:outline-3 has-focus-visible:outline-brand-600"
          >
            <input
              type="radio"
              name={name}
              value={n}
              checked={value === n}
              onChange={() => setValue(n)}
              className="absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0"
              aria-label={`${n} out of 5: ${WORDS[n]}`}
            />
            <Icon
              name="star"
              size={38}
              strokeWidth={1.4}
              fill={n <= value ? 'currentColor' : 'none'}
              className={cn(n <= value ? 'text-star' : 'text-line-strong')}
            />
          </label>
        ))}
        <span aria-hidden="true" className="ml-2 font-bold">
          {WORDS[value]}
        </span>
      </div>
    </fieldset>
  )
}

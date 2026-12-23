'use client'
import Link from 'next/link'
import { useDeferredValue, useState } from 'react'
import { Icon } from '@/components/ui/icons'
import type { QuestionGroup } from '@/lib/questions'

const plain = (s: string) => s.toLowerCase().replace(/[’']/g, '')

/** Every question on one page, with a box that keeps only the ones about the words you type. */
export function FaqList({ groups }: { groups: QuestionGroup[] }) {
  const [typed, setTyped] = useState('')
  const words = plain(useDeferredValue(typed)).split(/\s+/).filter(Boolean)
  const shown = groups
    .map((g) => ({
      ...g,
      items: g.items.filter((i) => {
        const hay = plain(`${i.q} ${i.a} ${i.words ?? ''}`)
        return words.every((w) => hay.includes(w))
      }),
    }))
    .filter((g) => g.items.length > 0)
  const found = shown.reduce((n, g) => n + g.items.length, 0)
  return (
    <div className="grid grid-cols-1 items-start gap-x-14 gap-y-8 lg:grid-cols-[17rem_1fr]">
      <div className="lg:sticky lg:top-28">
        <label
          htmlFor="faq-q"
          className="flex h-[3.25rem] items-center gap-2.5 rounded-2xl bg-field pl-4 pr-2 focus-within:outline focus-within:outline-3 focus-within:outline-brand-600"
        >
          <span className="sr-only">Search the questions</span>
          <Icon name="search" size={20} className="shrink-0 text-brand-700" />
          <input
            id="faq-q"
            type="search"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="refund, code, password"
            autoComplete="off"
            className="bare-input h-full w-full min-w-0 bg-transparent text-base placeholder:text-muted"
          />
        </label>
        <p aria-live="polite" className="mt-2 px-1 text-sm text-muted empty:hidden">
          {words.length > 0 && (found === 1 ? '1 answer' : `${found} answers`)}
        </p>
        <nav aria-label="Topics" className="mt-4 hidden lg:block">
          <ul>
            {shown.map((g) => (
              <li key={g.id}>
                <a
                  href={`#${g.id}`}
                  className="touch-target flex items-center rounded-xl px-3 font-semibold hover:bg-surface"
                >
                  {g.name}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <div className="min-w-0 space-y-11">
        {shown.map((g) => (
          <section key={g.id} aria-labelledby={g.id}>
            <h2
              id={g.id}
              className="scroll-mt-28 text-xl font-bold leading-tight sm:text-[1.65rem]"
            >
              {g.name}
            </h2>
            <div className="mt-3 divide-y divide-line border-y border-line">
              {g.items.map((i) => (
                <details key={i.q} open={words.length > 0 && found <= 3} className="group">
                  <summary className="touch-target flex cursor-pointer list-none items-center justify-between gap-4 py-3.5 text-[1.05rem] font-bold [&::-webkit-details-marker]:hidden">
                    {i.q}
                    <Icon
                      name="chevron-down"
                      className="shrink-0 text-brand-700 transition-transform group-open:rotate-180"
                    />
                  </summary>
                  <p className="max-w-[64ch] pb-5">
                    {i.a}{' '}
                    {i.link && (
                      <Link
                        href={i.link[1]}
                        className="font-semibold text-brand-700 underline underline-offset-2"
                      >
                        {i.link[0]}
                      </Link>
                    )}
                  </p>
                </details>
              ))}
            </div>
          </section>
        ))}
        {found === 0 && (
          <p className="text-[1.05rem]">
            No answer has these words. Try one word, or{' '}
            <Link href="/contact" className="font-semibold text-brand-700 underline">
              ask us
            </Link>
            .
          </p>
        )}
      </div>
    </div>
  )
}

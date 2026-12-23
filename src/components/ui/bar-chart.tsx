'use client'
import { useState } from 'react'
import { formatNaira } from '@/lib/money'
import { Bars } from './bars'

export type BarDay = { label: string; value: number; note?: string }

/**
 * One row of numbers over time, with the chosen day written out above the bars and every number in a table that can be opened.
 * An empty row says so instead of showing an empty plot.
 */
export function BarChart({
  data,
  label,
  unit = 'count',
}: {
  data: BarDay[]
  label: string
  unit?: 'count' | 'naira'
}) {
  const last = data.length - 1
  const [at, setAt] = useState(last)
  const show = (n: number) => (unit === 'naira' ? formatNaira(n) : n.toLocaleString('en-NG'))
  if (data.length === 0 || data.every((d) => d.value === 0))
    return (
      <p className="rounded-[1.1rem] bg-surface px-4 py-8 text-center text-muted">
        Nothing in this period yet.
      </p>
    )
  const day = data[Math.min(at, last)]!
  return (
    <figure>
      <figcaption className="sr-only">{label}</figcaption>
      <p aria-live="polite" className="flex items-baseline justify-between gap-3">
        <span className="font-semibold text-muted">{day.label}</span>
        <span>
          <span className="display nums text-lg font-bold">{show(day.value)}</span>
          {day.note && <span className="ml-2 text-sm text-muted">{day.note}</span>}
        </span>
      </p>
      <Bars
        values={data.map((d) => d.value)}
        chosen={Math.min(at, last)}
        onChoose={setAt}
        rest={last}
        label={label}
        className="mt-3 h-36 border-b border-line-strong"
      />
      <p aria-hidden="true" className="mt-1.5 flex justify-between text-sm text-muted">
        <span>{data[0]!.label}</span>
        {data.length > 4 && <span>{data[Math.floor(last / 2)]!.label}</span>}
        <span>{data[last]!.label}</span>
      </p>
      <details className="mt-2 text-sm">
        <summary className="touch-target inline-flex cursor-pointer items-center font-semibold text-brand-700">
          Show the numbers
        </summary>
        <table className="nums w-full">
          <caption className="sr-only">{label}</caption>
          <tbody>
            {data.map((d, i) => (
              <tr key={d.label + i} className="border-t border-line">
                <th scope="row" className="py-1.5 text-left font-normal">
                  {d.label}
                </th>
                <td className="py-1.5 text-right font-semibold">{show(d.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}

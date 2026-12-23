import type { ReactNode } from 'react'

/** Text in square brackets is still open: something the owner or a lawyer has to fill in. It is marked so it is easy to spot. */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|\[[^\]]{3,}\])/g
  let last = 0
  let i = 0
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const t = m[0]
    out.push(
      t.startsWith('**') ? (
        <strong key={`${key}${i}`}>{t.slice(2, -2)}</strong>
      ) : (
        <mark key={`${key}${i}`} className="rounded bg-cuke-200 box-decoration-clone px-1 text-ink">
          {t}
        </mark>
      ),
    )
    last = m.index + t.length
    i++
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim())

const slug = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/^[\d.]+\s*/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/** The headings of a text, for the list of contents. */
export const headingsOf = (source: string) =>
  [...source.matchAll(/^## (.+)$/gm)].map((m) => ({ id: slug(m[1]!), text: m[1]! }))

const BULLET = /^\s*-\s+/
/** "4.2 Some text": the number hangs in the margin. */
const NUMBERED = /^(\d+\.\d+)\s+/

/** Draws our own legal texts: headings, paragraphs, numbered paragraphs, lists and tables. No HTML passes through. */
export function MarkdownLite({ source }: { source: string }) {
  const lines = source.split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  let n = 0
  while (i < lines.length) {
    const line = lines[i]!
    const key = `b${n++}`
    if (!line.trim()) {
      i++
    } else if (line.startsWith('## ')) {
      const text = line.slice(3)
      blocks.push(
        <h2
          key={key}
          id={slug(text)}
          className="scroll-mt-28 pt-7 text-xl font-bold leading-tight first:pt-0"
        >
          {text}
        </h2>,
      )
      i++
    } else if (line.trim().startsWith('|')) {
      const rows: string[][] = []
      while (i < lines.length && lines[i]!.trim().startsWith('|')) {
        const l = lines[i++]!
        if (!/^\s*\|[\s:|-]+\|\s*$/.test(l)) rows.push(cells(l))
      }
      const [head = [], ...body] = rows
      blocks.push(
        // on a phone every row becomes a small block, with the name of the column in front of the text
        <table key={key} className="w-full border-y border-line text-left max-sm:block">
          <thead className="max-sm:sr-only">
            <tr>
              {head.map((c) => (
                <th key={c} scope="col" className="border-b-2 border-ink py-2 pr-5 font-bold">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line max-sm:block">
            {body.map((r, ri) => (
              <tr key={ri} className="max-sm:block max-sm:py-3">
                {r.map((c, j) => (
                  <td key={j} className="py-3 pr-5 align-top max-sm:block max-sm:py-0.5">
                    {j > 0 && <b className="sm:hidden">{head[j]}: </b>}
                    {inline(c, `${key}${ri}c${j}`)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      )
    } else if (BULLET.test(line)) {
      const items: string[] = []
      while (i < lines.length && BULLET.test(lines[i]!)) items.push(lines[i++]!.replace(BULLET, ''))
      blocks.push(
        <ul key={key} className="list-disc space-y-1.5 pl-[3.9rem] marker:text-brand-700">
          {items.map((t, j) => (
            <li key={j}>{inline(t, `${key}${j}`)}</li>
          ))}
        </ul>,
      )
    } else {
      const p: string[] = []
      while (
        i < lines.length &&
        lines[i]!.trim() &&
        !lines[i]!.startsWith('## ') &&
        !lines[i]!.trim().startsWith('|') &&
        !BULLET.test(lines[i]!)
      )
        p.push(lines[i++]!)
      const text = p.join(' ')
      const number = NUMBERED.exec(text)?.[1]
      blocks.push(
        number ? (
          <p key={key} className="relative pl-11">
            <span className="nums absolute left-0 text-muted">{number}</span>
            {inline(text.replace(NUMBERED, ''), key)}
          </p>
        ) : (
          <p key={key}>{inline(text, key)}</p>
        ),
      )
    }
  }
  return <div className="space-y-3.5 leading-relaxed">{blocks}</div>
}

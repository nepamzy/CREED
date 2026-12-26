/** How many pieces come in one: what the shop typed in the form, and the words the customer reads. */
export type Packs = { item: number | null; sizes: Record<string, number> }
export const NO_PACKS: Packs = { item: null, sizes: {} }

const WRONG = 'Say how many come in one as a whole number, like 12, or leave it empty.'

/** The boxes `packItem`, and `pack.<key>` with `packName.<key>` for each size. An empty box is not said. */
export function readPacks(
  fd: FormData,
): { item: number | null; sizes: Record<string, number> } | { error: string } {
  const count = (v: unknown) => {
    const text = String(v ?? '').trim()
    if (!text) return null
    const n = /^\d{1,5}$/.test(text) ? Number(text) : 0
    return n >= 1 && n <= 10_000 ? n : undefined
  }
  const item = count(fd.get('packItem'))
  if (item === undefined) return { error: WRONG }
  const sizes: Record<string, number> = {}
  for (const [field, value] of fd.entries()) {
    if (!field.startsWith('pack.')) continue
    const name = String(fd.get(`packName.${field.slice(5)}`) ?? '')
      .trim()
      .replace(/\s+/g, ' ')
    const n = count(value)
    if (n === undefined) return { error: WRONG }
    if (n !== null && name) sizes[name] = n
  }
  return { item, sizes }
}

/** "12 in one pack" */
export const packWords = (n: number, unit: string | null | undefined) =>
  `${n} in one ${unit || 'pack'}`

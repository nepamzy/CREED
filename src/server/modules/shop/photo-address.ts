/** Sizes a page may ask for. A fixed list, so nobody can make the server draw endless versions of one photo. */
export const WIDTHS = [200, 400, 600, 900, 1400] as const

export type PhotoAsk = { width: number; jpg: boolean; slot: number; v: number | null }

/**
 * What the address of a photo asks for. Every address costs a drawing before the hosting network has it, so there must not be endless
 * ones: a word that is not known, twice the same one or a value that is not on the list is no address at all (`null`).
 */
export function readPhotoAsk(q: URLSearchParams, slots: readonly string[] = []): PhotoAsk | null {
  const allowed: Record<string, (v: string) => boolean> = {
    v: (v) => /^[1-9]\d{8,10}$/.test(v),
    w: (v) => WIDTHS.some((w) => String(w) === v),
    f: (v) => v === 'jpg',
    n: (v) => slots.includes(v),
  }
  const names = [...q.keys()]
  if (new Set(names).size !== names.length) return null
  for (const [name, value] of q)
    if (!Object.hasOwn(allowed, name) || !allowed[name]!(value)) return null
  const v = q.get('v')
  return {
    width: Number(q.get('w') ?? 900),
    jpg: q.has('f'),
    slot: Number(q.get('n') ?? 0),
    v: v ? Number(v) : null,
  }
}

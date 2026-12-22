import { z } from 'zod'

export const SORTS = {
  recommended: 'Best match',
  popular: 'Most bought',
  nearest: 'Nearest first',
  price_asc: 'Lowest price',
  price_desc: 'Highest price',
  newest: 'Newest',
} as const
export type Sort = keyof typeof SORTS

const slug = z
  .string()
  .regex(/^[a-z0-9-]{2,60}$/)
  .optional()
  .catch(undefined)
/** Naira typed by a person ("5,000", "₦5000") to whole kobo. */
const naira = z
  .string()
  .transform((v) => v.replace(/[₦,\s]/g, ''))
  .pipe(z.string().regex(/^\d{1,8}$/))
  .transform((v) => Number(v) * 100)
  .refine((v) => v > 0)
  .optional()
  .catch(undefined)

/** Query-string filters for browsing. Everything is checked; anything unknown falls back to a safe default. */
const schema = z.object({
  q: z.string().trim().max(80).catch('').default(''),
  category: slug,
  open: z.literal('1').optional().catch(undefined),
  deals: z.literal('1').optional().catch(undefined),
  min: naira,
  max: naira,
  condition: z.enum(['new', 'used', 'refurbished']).optional().catch(undefined),
  sort: z
    .enum(Object.keys(SORTS) as [Sort, ...Sort[]])
    .catch('recommended')
    .default('recommended'),
  page: z.coerce.number().int().min(1).max(100).catch(1).default(1),
})
export type Filters = z.infer<typeof schema>
type Query = Record<string, string | string[] | undefined>

export const parseFilters = (sp: Query): Filters =>
  schema.parse(
    Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])),
  )

/** The filters as a query string, with some of them changed. Changing anything but the page goes back to the first page. */
export function filterQuery(f: Filters, change: Partial<Record<keyof Filters, unknown>> = {}) {
  const next = { ...f, ...('page' in change ? {} : { page: 1 }), ...change }
  const p = new URLSearchParams()
  if (next.q) p.set('q', String(next.q))
  if (next.category) p.set('category', String(next.category))
  if (next.deals) p.set('deals', '1')
  if (next.open) p.set('open', '1')
  if (next.min) p.set('min', String(Math.round(Number(next.min) / 100)))
  if (next.max) p.set('max', String(Math.round(Number(next.max) / 100)))
  if (next.condition) p.set('condition', String(next.condition))
  if (next.sort && next.sort !== 'recommended') p.set('sort', String(next.sort))
  if (Number(next.page) > 1) p.set('page', String(next.page))
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** How many filters are on, for the button that opens them. The words, the category and the order do not count. */
export const filtersOn = (f: Filters) =>
  [f.open, f.deals, f.min, f.max, f.condition].filter(Boolean).length

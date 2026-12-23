'use client'
import { useState } from 'react'
import { Chip, ChoiceGroup } from '@/components/ui/choice'
import { Input } from '@/components/ui/fields'
import { MAX_CATEGORIES } from '@/server/modules/vendors-and-catalogue/shop-details'

export type ShopCategory = { id: string; slug: string; name: string }

/** What a shop sells. The order of tapping counts: the first one is the shop's main category. */
export function CategoryPicker({
  categories,
  start,
  startOther,
  state,
}: {
  categories: ShopCategory[]
  start?: (string | null | undefined)[]
  startOther?: string | null
  state: { field?: string; error?: string }
}) {
  const [chosen, setChosen] = useState<string[]>(() =>
    (start ?? []).filter((id): id is string => categories.some((c) => c.id === id)),
  )
  const at = (field: string) => (state.field === field ? state.error : undefined)
  const other = categories.find((c) => c.slug === 'other')
  const toggle = (id: string) =>
    setChosen((all) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id]))
  return (
    <>
      <ChoiceGroup
        field="category"
        legend="What do you sell?"
        hint={`Tap everything that fits, up to ${MAX_CATEGORIES}. The first one you tap is your main one.`}
        error={at('category')}
      >
        <div className="flex flex-wrap gap-2">
          {categories.map((c) => (
            <Chip
              key={c.id}
              type="checkbox"
              checked={chosen.includes(c.id)}
              disabled={!chosen.includes(c.id) && chosen.length >= MAX_CATEGORIES}
              onChange={() => toggle(c.id)}
            >
              {c.name}
              {chosen[0] === c.id && chosen.length > 1 && (
                <span className="rounded-full bg-cuke-400 px-2 py-0.5 text-xs font-bold text-ink">
                  Main
                </span>
              )}
            </Chip>
          ))}
        </div>
        {chosen.map((id) => (
          <input key={id} type="hidden" name="category" value={id} />
        ))}
      </ChoiceGroup>
      {other && chosen.includes(other.id) && (
        <Input
          label="What else do you sell?"
          name="otherCategory"
          maxLength={60}
          required
          defaultValue={startOther ?? undefined}
          error={at('otherCategory')}
        />
      )}
    </>
  )
}

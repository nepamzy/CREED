'use client'
import { useState } from 'react'
import { ActionButton } from '@/components/forms/action-button'
import { ActionForm } from '@/components/forms/action-form'
import { Chip, ChoiceGroup } from '@/components/ui/choice'
import { Input, Select } from '@/components/ui/fields'
import { setSettingAction } from '@/server/modules/engagement/actions'
import {
  RETURN_WORDS,
  type ReturnRule,
  type ReturnRules,
  type SettingKind,
} from '@/server/modules/engagement/settings-catalog'

/** The right field for one setting. Its limits are written next to it, so nobody has to guess. */
export function SettingEditor({
  settingKey,
  title,
  kind,
  value,
  categories,
}: {
  settingKey: string
  title: string
  kind: SettingKind
  value: unknown
  categories: { slug: string; name: string }[]
}) {
  if (kind.type === 'switch') {
    const on = value === true
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <p className="font-semibold">Now: {on ? kind.on : kind.off}</p>
        <ActionButton
          action={setSettingAction}
          fields={{ key: settingKey, value: on ? 'false' : 'true' }}
          label={`Change to “${on ? kind.off : kind.on}”`}
          variant={on ? 'secondary' : 'fresh'}
          size="md"
        />
      </div>
    )
  }
  if (kind.type === 'returns')
    return (
      <ReturnsEditor
        settingKey={settingKey}
        value={value as ReturnRules | null}
        categories={categories}
      />
    )
  const show = (n: number) => n.toLocaleString('en-NG')
  const v = Number(value)
  const now = kind.type === 'number' ? v : v / 100
  const unit = kind.type === 'naira' ? '₦' : kind.type === 'percent' ? '%' : kind.unit
  return (
    <ActionForm action={setSettingAction} submitLabel="Save">
      <input type="hidden" name="key" value={settingKey} />
      <Input
        key={String(value)}
        label={`${title} (${unit})`}
        hint={`From ${show(kind.min)} to ${show(kind.max)}.`}
        name="value"
        inputMode="decimal"
        required
        defaultValue={String(now)}
        className="max-w-60"
      />
    </ActionForm>
  )
}

function ReturnsEditor({
  settingKey,
  value,
  categories,
}: {
  settingKey: string
  value: ReturnRules | null
  categories: { slug: string; name: string }[]
}) {
  const [base, setBase] = useState<ReturnRule>(value?.default ?? 'case_by_case')
  const [never, setNever] = useState(
    () =>
      new Set(
        Object.entries(value?.categories ?? {})
          .filter(([, r]) => r === 'not_returnable')
          .map(([k]) => k),
      ),
  )
  const rules: ReturnRules = {
    default: base,
    categories: {
      // rules this page has no field for stay as they are
      ...Object.fromEntries(
        Object.entries(value?.categories ?? {}).filter(([, r]) => r !== 'not_returnable'),
      ),
      ...Object.fromEntries([...never].sort().map((s) => [s, 'not_returnable' as const])),
    },
  }
  return (
    <ActionForm action={setSettingAction} submitLabel="Save">
      <input type="hidden" name="key" value={settingKey} />
      <input type="hidden" name="value" value={JSON.stringify(rules)} />
      <Select
        label="Most items"
        value={base}
        onChange={(e) => setBase(e.target.value as ReturnRule)}
      >
        {(Object.keys(RETURN_WORDS) as ReturnRule[]).map((r) => (
          <option key={r} value={r}>
            {RETURN_WORDS[r]}
          </option>
        ))}
      </Select>
      <ChoiceGroup
        legend="Can never be returned"
        hint="Tap a category to add it or take it off the list."
      >
        <span className="flex flex-wrap gap-2">
          {categories.map((c) => (
            <Chip
              key={c.slug}
              type="checkbox"
              checked={never.has(c.slug)}
              onChange={() =>
                setNever((old) => {
                  const next = new Set(old)
                  if (!next.delete(c.slug)) next.add(c.slug)
                  return next
                })
              }
            >
              {c.name}
            </Chip>
          ))}
        </span>
      </ChoiceGroup>
    </ActionForm>
  )
}

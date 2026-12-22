import type { SelectHTMLAttributes } from 'react'
import { Select } from '@/components/ui/fields'
import type { Area } from '@/server/modules/shop/types'

/** The areas Creed covers, grouped by the part of Kaduna they are in. */
export function AreaSelect({
  areas,
  label = 'Area',
  hint,
  error,
  ...props
}: { areas: Area[]; label?: string; hint?: string; error?: string } & Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  'children'
>) {
  const zones = [...new Set(areas.map((a) => a.zone))]
  return (
    <Select label={label} hint={hint} error={error} {...props}>
      <option value="" disabled>
        Choose an area
      </option>
      {zones.map((z) => (
        <optgroup key={z} label={z}>
          {areas
            .filter((a) => a.zone === z)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </optgroup>
      ))}
    </Select>
  )
}

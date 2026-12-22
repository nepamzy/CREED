import { useId } from 'react'
import { MONTHS } from '@/lib/birthday'
import { cn } from './cn'
import { control } from './fields'

/** Day, month and year in three boxes: quicker on a phone than turning a calendar back twenty years. */
export function BirthdayField({ error, hint }: { error?: string; hint?: string }) {
  const id = useId()
  const box = {
    required: true,
    'aria-invalid': Boolean(error),
    'aria-describedby': cn(hint && `${id}-hint`, error && `${id}-err`) || undefined,
  }
  return (
    <fieldset data-field="birthday" className="min-w-0 space-y-1.5">
      <legend className="mb-1.5 font-semibold">Birthday</legend>
      <div className="grid grid-cols-[4.6rem_minmax(0,1fr)_5.6rem] gap-2">
        <input
          {...box}
          name="birthDay"
          aria-label="Day you were born"
          placeholder="Day"
          inputMode="numeric"
          pattern="[0-9]{1,2}"
          maxLength={2}
          autoComplete="bday-day"
          className={control}
        />
        <select
          {...box}
          name="birthMonth"
          aria-label="Month you were born"
          defaultValue=""
          autoComplete="bday-month"
          className={control}
        >
          <option value="" disabled>
            Month
          </option>
          {MONTHS.map((m, i) => (
            <option key={m} value={i + 1}>
              {m}
            </option>
          ))}
        </select>
        <input
          {...box}
          name="birthYear"
          aria-label="Year you were born"
          placeholder="Year"
          inputMode="numeric"
          pattern="[0-9]{4}"
          maxLength={4}
          autoComplete="bday-year"
          className={control}
        />
      </div>
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-err`} role="alert" className="text-sm font-semibold text-danger-700">
          {error}
        </p>
      )}
    </fieldset>
  )
}

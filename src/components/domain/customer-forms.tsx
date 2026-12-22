'use client'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { BirthdayField } from '@/components/ui/birthday-field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/fields'
import { updateProfileAction } from '@/server/modules/customer/actions'

export function ProfileForm({
  name,
  phone,
  birthday,
}: {
  name: string
  phone: string
  /** Written out. Once given it stays: it is how we know somebody is 18 or older. */
  birthday: string | null
}) {
  const { state, pending, form } = useForm(updateProfileAction, {})
  const at = (field: string) => (state.field === field ? state.error : undefined)
  return (
    <form {...form} noValidate className="space-y-4">
      <FormNote error={state.field ? undefined : state.error} message={state.message} />
      <Input
        label="Your name"
        name="fullName"
        defaultValue={name}
        maxLength={80}
        autoComplete="name"
        required
        error={at('fullName')}
      />
      <Input
        label="Phone number"
        name="phone"
        type="tel"
        inputMode="tel"
        defaultValue={phone}
        autoComplete="tel"
        required
        hint="A rider calls you on this number when they are close."
        error={at('phone')}
      />
      {birthday ? (
        <div>
          <p className="font-semibold">Birthday</p>
          <p>{birthday}</p>
          <p className="text-sm text-muted">Is it wrong? Write to us and we correct it.</p>
        </div>
      ) : (
        <BirthdayField
          hint="You have to be 18 or older. Only you can see it."
          error={at('birthday')}
        />
      )}
      <Button type="submit" size="lg" disabled={pending}>
        {pending ? 'Saving…' : 'Save'}
      </Button>
    </form>
  )
}

import { Input } from '@/components/ui/fields'

export function ReferralField({ start, error }: { start?: string; error?: string }) {
  return (
    <Input
      label="Code from the person who brought you (optional)"
      name="referral"
      maxLength={40}
      defaultValue={start}
      error={error}
    />
  )
}

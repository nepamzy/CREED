'use client'
import { useState } from 'react'
import { Input } from '@/components/ui/fields'
import { codeOwnerAction } from '@/server/modules/identity-and-access/actions'

export function ReferralField({ start, error }: { start?: string; error?: string }) {
  const [said, setSaid] = useState<{ good: boolean; text: string } | null>(null)
  async function look(code: string) {
    if (!code.trim()) return setSaid(null)
    const found = await codeOwnerAction(code)
    if (!found) return setSaid(null)
    setSaid(
      found.name
        ? { good: true, text: `Successful. You are linked with ${found.name}.` }
        : { good: false, text: 'Nobody has that code. Check it, or leave the box empty.' },
    )
  }
  return (
    <div>
      <Input
        label="Invite code (optional)"
        name="referral"
        maxLength={40}
        defaultValue={start}
        error={error}
        onBlur={(e) => void look(e.target.value)}
      />
      <p role="status" className={said?.good ? 'mt-1 font-bold text-leaf' : 'mt-1 text-sm'}>
        {said?.text}
      </p>
    </div>
  )
}

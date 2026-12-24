import 'server-only'
import { createHmac } from 'node:crypto'
import { pickupCodeSecret } from '@/lib/env'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { decryptField, encryptField } from '@/server/security/field-crypto'
import { parseSignature } from '@/server/modules/orders-and-state-machine/signature'
import { signaturesMatch } from './signature-match'

/**
 * What Creed keeps about a person: a name, a birthday, a phone number and the signature they sign deliveries with. The tables are closed to
 * every API role, so everything here goes through the server's service client.
 */
export const toHex = (b: Buffer) => '\\x' + b.toString('hex')
const fromHex = (v: unknown): Buffer | null =>
  typeof v === 'string' && v.startsWith('\\x') ? Buffer.from(v.slice(2), 'hex') : null

/** Saves the signature a person chose. Once saved it is not replaced here (support can reset it). */
export async function saveSignature(userId: string, dataUrl: string): Promise<boolean> {
  const sig = parseSignature(dataUrl)
  if (!sig.ok) return false
  const { error } = await createSupabaseServiceClient()
    .from('user_signatures')
    .upsert({ user_id: userId, png: sig.hex }, { onConflict: 'user_id', ignoreDuplicates: true })
  return !error
}

export async function savedSignature(userId: string): Promise<Buffer | null> {
  const { data } = await createSupabaseServiceClient()
    .from('user_signatures')
    .select('png')
    .eq('user_id', userId)
    .maybeSingle()
  return fromHex(data?.png)
}

export async function hasSignature(userId: string): Promise<boolean> {
  const { count } = await createSupabaseServiceClient()
    .from('user_signatures')
    .select('user_id', { count: 'exact', head: true })
    .eq('user_id', userId)
  return (count ?? 0) > 0
}

export const SIGNATURE_MISMATCH =
  'This signature does not look like the one you saved. Please sign again, the way you normally do.'

/**
 * Compares a signature drawn now with the one the person saved. Someone who never saved one is not stopped; they are asked for it at
 * their next checkout. Returns an error message, or null when the signature may go ahead. The caller first makes sure that the order is
 * one that the person holding the phone may hand over. The tries are counted: whoever may try for ever learns to draw it.
 */
export async function signatureProblem(
  userId: string,
  nowPng: Buffer,
  at: { order: string; by: string },
): Promise<string | null> {
  const saved = await savedSignature(userId)
  if (!saved) return null
  const { data: mayTry } = await createSupabaseServiceClient().rpc('signature_try', {
    p_order: at.order,
    p_of: userId,
    p_by: at.by,
  })
  if (mayTry !== true)
    return 'Too many signatures that do not look like the saved one. Use the code instead, or ask us for help.'
  const r = signaturesMatch(saved, nowPng)
  if (r.ok) return null
  return r.reason === 'unreadable'
    ? 'The signature looks empty. Please sign again.'
    : SIGNATURE_MISMATCH
}

/** The same number always gives the same fingerprint, and the number cannot be read back from it. It stops one phone from collecting many welcome gifts. */
export function phoneFingerprint(phone: string): string {
  return createHmac('sha256', `phone:${pickupCodeSecret()}`).update(phone).digest('hex')
}

/** Saves the name, birthday and phone number a person gave. The phone number is encrypted; the name is also what we call them on screen. */
export async function saveProfileDetails(
  userId: string,
  a: { fullName: string; phone: string; birthday?: string },
): Promise<boolean> {
  const sb = createSupabaseServiceClient()
  const { error } = await sb.from('profile_details').upsert(
    {
      user_id: userId,
      full_name: a.fullName,
      ...(a.birthday ? { birthday: a.birthday } : {}),
      phone_cipher: encryptField(a.phone),
      phone_hash: phoneFingerprint(a.phone),
    },
    { onConflict: 'user_id' },
  )
  if (error) return false
  await sb
    .from('profiles')
    .update({ display_name: a.fullName.slice(0, 80) })
    .eq('id', userId)
  return true
}

/** What a person gave, read back for their own pages and applications. Null when they never gave anything. */
export async function profileDetails(
  userId: string,
): Promise<{ fullName: string; phone: string; birthday: string | null } | null> {
  const { data } = await createSupabaseServiceClient()
    .from('profile_details')
    .select('full_name, phone_cipher, birthday')
    .eq('user_id', userId)
    .maybeSingle()
  if (!data?.phone_cipher) return null
  try {
    return {
      fullName: data.full_name,
      phone: decryptField(data.phone_cipher),
      birthday: data.birthday,
    }
  } catch {
    return null
  }
}

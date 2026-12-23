import 'server-only'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { decryptField } from '@/server/security/field-crypto'

type Person = { name: string | null; phone: string | null }
export type CustomerContact = Person & {
  /** What the customer wrote for the rider. */
  note: string | null
  /** Set when somebody else receives the parcel: the person who paid for it. */
  buyer: Person | null
}

const open = (cipher: string | null): string | null => {
  try {
    return cipher ? decryptField(cipher) : null
  } catch {
    return null
  }
}

/**
 * How the rider reaches the people at the door. The database only answers for the rider who has the delivery, and only while it is
 * going on; the phone numbers are decrypted here.
 */
export async function riderCustomerContact(assignmentId: string): Promise<CustomerContact | null> {
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('rider_customer_contact', { p_assignment: assignmentId })
  if (error || !data) return null
  const d = data as {
    phone_cipher: string | null
    name: string | null
    note: string | null
    buyer_phone_cipher: string | null
    buyer_name: string | null
  }
  const buyer = { name: d.buyer_name, phone: open(d.buyer_phone_cipher) }
  return {
    name: d.name,
    phone: open(d.phone_cipher),
    note: d.note,
    buyer: buyer.phone ? buyer : null,
  }
}

// Moves every encrypted value to the key that BANK_DATA_KEY_ID names. Use it when a key has to be replaced:
//   1. add the new key to BANK_DATA_KEYS (keep the old one), name it in BANK_DATA_KEY_ID and redeploy
//   2. node --env-file=<file with the settings> scripts/rotate-keys.mjs --dry-run     then without --dry-run
//   3. when it says "left on an old key: 0" everywhere, take the old key out of BANK_DATA_KEYS
// It prints numbers only, never an account number, a phone number or a key. Running it twice does no harm.
import { createClient } from '@supabase/supabase-js'
import { currentKeyId, decrypt, encrypt, keyIdOf } from './lib/bank-crypto.mjs'

const dry = process.argv.includes('--dry-run')
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  global: { headers: { 'x-creed-door': process.env.SUPABASE_DOOR_KEY ?? '' } },
  auth: { persistSession: false, autoRefreshToken: false },
})
const current = currentKeyId() // stops here when the keys are missing or wrong
const COLUMNS = [
  ['vendor_bank_accounts', 'vendor_id', 'account_cipher'],
  ['rider_bank_accounts', 'rider_id', 'account_cipher'],
  ['profile_details', 'user_id', 'phone_cipher'],
  ['customer_addresses', 'id', 'receiver_phone_cipher'],
  ['order_destinations', 'order_id', 'receiver_phone_cipher'],
]
const PAGE = 500
for (const [table, key, column] of COLUMNS) {
  let moved = 0
  let left = 0
  let after = null
  for (;;) {
    let q = sb
      .from(table)
      .select(`${key}, ${column}`)
      .not(column, 'is', null)
      .order(key)
      .limit(PAGE)
    if (after) q = q.gt(key, after)
    const { data, error } = await q
    if (error) throw new Error(`${table} could not be read (${error.code ?? 'error'})`)
    for (const row of data) {
      const old = row[column]
      if (keyIdOf(old) === current) continue
      if (dry) {
        left++
        continue
      }
      // only if nobody changed the value in the meantime
      const { error: e, count } = await sb
        .from(table)
        .update({ [column]: encrypt(decrypt(old)) }, { count: 'exact' })
        .eq(key, row[key])
        .eq(column, old)
      if (e) throw new Error(`${table} could not be saved (${e.code ?? 'error'})`)
      if (count) moved++
      else left++
    }
    if (data.length < PAGE) break
    after = data.at(-1)[key]
  }
  console.log(`${table}: moved ${moved}, left on an old key: ${left}`)
}

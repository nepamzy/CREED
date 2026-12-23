import 'server-only'
import { cookies } from 'next/headers'
import { BAG_COOKIE, decodeBag, encodeBag, type BagLine } from '@/lib/bag'
import { SESSION_COOKIE_OPTIONS } from '@/lib/supabase/shared'

export const readBag = async () => decodeBag((await cookies()).get(BAG_COOKIE)?.value)

/** Only from a server action or a route handler: pages cannot set cookies. */
export async function writeBag(lines: BagLine[]) {
  const store = await cookies()
  if (lines.length === 0) store.delete(BAG_COOKIE)
  else
    store.set(BAG_COOKIE, encodeBag(lines), {
      ...SESSION_COOKIE_OPTIONS,
      maxAge: 60 * 60 * 24 * 30,
    })
}

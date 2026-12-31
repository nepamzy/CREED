'use server'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { forget } from '@/server/kept'
import { PAGES_TAG } from '@/server/modules/shop/queries'
import { readPremises } from '@/lib/upfront'
import {
  dbFailed,
  done,
  failed,
  gate,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'
import { myShop } from './my-shop'

/** The shop says where its door is and how much it needs before delivery. */
export async function savePremisesAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const me = await myShop()
  if ('state' in me) return me.state
  const read = readPremises(fd)
  if ('error' in read) return failed(read.error, read.field)
  if (!read.premises) return failed('Tick the box if you have a physical shop.', 'hasShop')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('shop_premises_set', {
    p_vendor: me.shop.id,
    p_address: read.premises.address,
    p_number: read.premises.number,
    p_percent: read.premises.percent,
  })
  if (error) return dbFailed(error, 'We could not save that. Please try again.')
  revalidatePath('/vendor/profile')
  return done('Saved.')
}

/** The owner of Creed, after somebody has been to the shop. */
export async function decidePremisesAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate({ roles: ['platform_admin'], aal: 'aal2' })
  if ('state' in g) return g.state
  const vendor = z.uuid().safeParse(text(fd, 'vendorId', 40))
  if (!vendor.success) return failed('That shop was not found.')
  const allow = fd.get('allow') === '1'
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('admin_premises_decide', {
    p_vendor: vendor.data,
    p_allow: allow,
  })
  if (error) return dbFailed(error, 'This could not be changed.')
  forget(PAGES_TAG)
  revalidatePath(`/admin/vendors/${vendor.data}`)
  return done(allow ? 'Paying before delivery is on.' : 'Paying before delivery is off.')
}

/** Payment first only: pay on delivery is not offered for this shop. */
export async function payFirstOnlyAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate({ roles: ['platform_admin'], aal: 'aal2' })
  if ('state' in g) return g.state
  const vendor = z.uuid().safeParse(text(fd, 'vendorId', 40))
  if (!vendor.success) return failed('That shop was not found.')
  const only = fd.get('only') === '1'
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('admin_premises_only', { p_vendor: vendor.data, p_only: only })
  if (error) return dbFailed(error, 'This could not be changed.')
  forget(PAGES_TAG)
  revalidatePath(`/admin/vendors/${vendor.data}`)
  return done(only ? 'This shop is now payment first only.' : 'Pay on delivery is offered again.')
}

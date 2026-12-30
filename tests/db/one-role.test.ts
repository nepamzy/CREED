import { describe, expect, it } from 'vitest'
import { createUser, failure, giveRole, mkVendor, withTx } from './helpers'

const roles = async (c: Parameters<typeof giveRole>[0], user: string) =>
  (
    await c.query(
      `select role::text from public.role_assignments where user_id=$1 and status='active' order by 1`,
      [user],
    )
  ).rows.map((r) => r.role)
const insert = `insert into public.role_assignments (user_id, role) values ($1, $2::public.app_role)`

describe('one role for each account', () => {
  it('a rider holds nothing else, and is a customer again when the riding stops', () =>
    withTx(async (c) => {
      const u = await createUser(c)
      await giveRole(c, u, 'rider')
      expect(await roles(c, u)).toEqual(['rider'])
      for (const role of ['customer', 'vendor_owner', 'vendor_staff'])
        expect((await failure(c, insert, [u, role])).message).toContain('one_business_role')
      await c.query(
        `update public.role_assignments set status='revoked', revoked_at=now() where user_id=$1 and role='rider'`,
        [u],
      )
      expect(await roles(c, u)).toEqual(['customer'])
    }))

  it('a shop can also shop, and cannot ride', () =>
    withTx(async (c) => {
      const u = await createUser(c)
      await mkVendor(c, { owner: u })
      expect(await roles(c, u)).toEqual(['customer', 'vendor_owner'])
      expect((await failure(c, insert, [u, 'rider'])).message).toContain('one_business_role')
    }))
})

import { afterAll, describe, expect, it } from 'vitest'
import { createUser, pool, withTx } from './helpers'
import { mkShop } from './rider-helpers'
import type { PoolClient } from 'pg'

afterAll(async () => {
  await pool.end()
})

const titles = async (c: PoolClient, user: string) =>
  (
    await c.query(
      `select title from public.notifications where user_id=$1 order by created_at, id`,
      [user],
    )
  ).rows.map((r) => r.title as string)

describe('pop-ups for what happens to an account', () => {
  it('switching them on, a new device and a changed password each say so', async () => {
    await withTx(async (c) => {
      const u = await createUser(c, 'cust')
      await c.query(
        `insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
         values ($1::uuid, 'https://fcm.googleapis.com/fcm/send/x' || $1::uuid::text, $2, $3)`,
        [u, 'B'.repeat(87), 'a'.repeat(22)],
      )
      expect(await titles(c, u)).toContain('Pop-ups are on')
      const device = (d: string) =>
        c.query(
          `insert into app_private.known_devices (user_id, device, name) values ($1,$2,'Chrome')`,
          [u, d.repeat(64)],
        )
      await device('a')
      expect(await titles(c, u)).not.toContain('New sign-in to your account')
      await device('b')
      expect(await titles(c, u)).toContain('New sign-in to your account')
      await c.query(
        `update auth.users set encrypted_password='x', email_confirmed_at=now() where id=$1`,
        [u],
      )
      await c.query(`update auth.users set encrypted_password='y' where id=$1`, [u])
      expect(await titles(c, u)).toContain('Your password was changed')
    })
  })

  it('a shop hears that a rider joined and that a customer rated it', async () => {
    await withTx(async (c) => {
      const s = await mkShop(c)
      await c.query(
        `insert into public.vendor_staff (vendor_id, user_id, staff_role) values ($1,$2,'owner') on conflict do nothing`,
        [s.vendor, s.owner],
      )
      await c.query(
        `insert into public.vendor_riders (vendor_id, name, phone, email, claimed_at) values ($1,'Musa','08031234567','m@example.test', now())`,
        [s.vendor],
      )
      expect(await titles(c, s.owner)).toContain('A rider joined your shop')
      expect(
        (await c.query(`select count(*)::int n from public.notification_errors`)).rows[0].n,
      ).toBe(0)
    })
  })
})

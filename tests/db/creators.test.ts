import { afterAll, describe, expect, it } from 'vitest'
import {
  AAL2,
  addToCart,
  as,
  createOrderAs,
  createUser,
  mkProduct,
  mkVendor,
  pool,
  svc,
  withTx,
} from './helpers'

afterAll(async () => {
  await pool.end()
})

describe('opening and the creators’ offer', () => {
  it('tells everybody once when ordering opens', () =>
    withTx(async (c) => {
      const who = await createUser(c)
      await c.query(`update public.platform_settings set value='false' where key='ordering_open'`)
      await c.query(`update public.platform_settings set value='true' where key='ordering_open'`)
      await c.query(`update public.platform_settings set value='false' where key='ordering_open'`)
      await c.query(`update public.platform_settings set value='true' where key='ordering_open'`)
      const told = await c.query(
        `select count(*)::int n from public.notifications where user_id=$1 and title='Shopping is open on Creed'`,
        [who],
      )
      expect(told.rows[0].n).toBe(1)
    }))

  it('gives a creator’s shop the offer once it is approved', () =>
    withTx(async (c) => {
      const [owner, buyer] = [await createUser(c), await createUser(c)]
      const shop = await mkVendor(c, { owner })
      await c.query(
        `insert into public.vendor_invites (token, label, deal, used_by, used_at) values ('abababababababababababab', 'Ada', true, $1, now())`,
        [owner],
      )
      await c.query(`update public.platform_settings set value='true' where key='ordering_open'`)
      await c.query(
        `insert into public.vendor_applications (applicant_id, business_name, contact_phone, category_id, description, pickup_location_text, terms_accepted_at, vendor_id)
         select $1, 'Ada’s', '+2348012345678', category_id, 'Home cooked food every day', 'Barnawa market, shop 4', now(), id from public.vendors where id=$2`,
        [owner, shop.id],
      )
      await c.query(
        `update public.vendor_applications set status='approved', decided_at=now() where applicant_id=$1`,
        [owner],
      )
      const item = await mkProduct(c, shop.id)
      await addToCart(c, AAL2(buyer), item)
      const order = await createOrderAs(c, AAL2(buyer))
      const kept = await c.query(
        `select commission_kobo, commission_bps from public.orders where id=$1`,
        [order],
      )
      expect(Number(kept.rows[0].commission_kobo)).toBe(0)
      expect(kept.rows[0].commission_bps).toBe(0)
    }))

  it('keeps creator links and the ranking from everybody else', () =>
    withTx(async (c) => {
      const who = await createUser(c)
      await as(c, AAL2(who), async () => {
        for (const sql of [
          `select public.admin_create_creator_invite('Ada')`,
          `select public.admin_creator_ranking()`,
          `select public.shop_code_owner('ADA')`,
        ]) {
          await c.query('savepoint s')
          await expect(c.query(sql)).rejects.toMatchObject({ code: '42501' })
          await c.query('rollback to savepoint s')
        }
      })
      await svc(c, async () => {
        expect((await c.query(`select public.shop_code_owner('NOBODY') n`)).rows[0].n).toBeNull()
      })
    }))
})

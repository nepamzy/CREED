import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  AAL2,
  PNG,
  PRIV_DENIED,
  createUser,
  failure,
  giveRole,
  mkOptionGroup,
  mkProduct,
  mkVendor,
  pool,
  svc,
  withTx,
} from './helpers'
import { callFails, vendorAct } from './rider-helpers'
import { paidOrder } from './refund-helpers'
import samples from '../words.json'

afterAll(async () => {
  await pool.end()
})

/** What people write for others to read never leads them away from Creed, and nobody but Creed speaks as Creed. The app is tested with the same samples. */

const asks = async (c: PoolClient, fn: string, text: string) =>
  (await c.query(`select app_private.${fn}($1) r`, [text])).rows[0].r as boolean
const PHONE = 'Call me on 0803 123 4567'

describe('which texts are refused', () => {
  it('knows a phone number, a link, a handle and an account number in every disguise', async () => {
    await withTx(async (c) => {
      for (const text of samples.away) expect(await asks(c, 'contact_in', text), text).toBe(true)
      for (const text of samples.fine) expect(await asks(c, 'contact_in', text), text).toBe(false)
    })
  })

  it('knows a name that pretends to be Creed', async () => {
    await withTx(async (c) => {
      for (const name of samples.creed)
        expect(await asks(c, 'sounds_like_creed', name), name).toBe(true)
      for (const name of samples.shops)
        expect(await asks(c, 'sounds_like_creed', name), name).toBe(false)
    })
  })

  it('looks at every box that others read, and says which one it was', async () => {
    await withTx(async (c) => {
      const owner = await createUser(c, 'owner')
      const v = await mkVendor(c, { owner })
      const p = await mkProduct(c, v.id)
      const { groupId, optionIds } = await mkOptionGroup(c, p, {
        options: [{ name: 'Large', delta: 0 }],
      })
      const rider = await createUser(c, 'rider')
      await giveRole(c, rider, 'rider')
      await c.query(
        `insert into public.rider_profiles (user_id, full_name, contact_phone, status) values ($1,'Test Rider','08000000000','approved')`,
        [rider],
      )
      for (const [sql, id, box] of [
        [`update public.products set name=$2 where id=$1`, p, 'name'],
        [`update public.products set description=$2 where id=$1`, p, 'description'],
        [`update public.products set section=$2 where id=$1`, p, 'section'],
        [`update public.products set unit=$2 where id=$1`, p, 'unit'],
        [`update public.product_option_groups set name=$2 where id=$1`, groupId, 'options'],
        [`update public.product_options set name=$2 where id=$1`, optionIds[0]!, 'options'],
        [`update public.vendors set name=$2 where id=$1`, v.id, 'businessName'],
        [`update public.vendors set description=$2 where id=$1`, v.id, 'description'],
        [`update public.vendors set pickup_location_text=$2 where id=$1`, v.id, 'pickup'],
        [`update public.vendors set other_category=$2 where id=$1`, v.id, 'otherCategory'],
        [`update public.profiles set display_name=$2 where id=$1`, owner, 'fullName'],
        [`update public.rider_profiles set full_name=$2 where user_id=$1`, rider, 'fullName'],
      ] as const)
        expect((await failure(c, sql, [id, PHONE])).message, sql).toBe(`contact_in_${box}`)
      expect(
        (await failure(c, `update public.vendors set name='Creed Support' where id=$1`, [v.id]))
          .message,
      ).toBe('name_like_creed')
    })
  })

  it('an old text stays where it is when something else about the item is changed', async () => {
    await withTx(async (c) => {
      const v = await mkVendor(c)
      const p = await mkProduct(c, v.id)
      await c.query(`alter table public.products disable trigger products_words`)
      await c.query(`update public.products set description=$2 where id=$1`, [p, PHONE])
      await c.query(`alter table public.products enable trigger products_words`)
      await c.query(`update public.products set price_kobo = 200000 where id=$1`, [p])
      await c.query(
        `update public.products set name = 'Another name', description=$2 where id=$1`,
        [p, PHONE],
      )
    })
  })

  it('a shop that says no cannot send the customer elsewhere with its reason', async () => {
    await withTx(async (c) => {
      const x = await paidOrder(c, { status: 'PAID' })
      const REJECT = `select public.vendor_transition_order($1,'reject',$2)`
      expect(
        (await callFails(c, AAL2(x.owner), REJECT, [x.order, 'Pay to my OPay 8031234567'])).message,
      ).toBe('contact_in_reason')
      await vendorAct(c, AAL2(x.owner), x.order, 'reject', 'We have run out of it today')
    })
  })

  it('a review leads nobody away either', async () => {
    await withTx(async (c) => {
      const x = await paidOrder(c)
      expect(
        (
          await callFails(c, AAL2(x.cust), `select public.create_review($1,5,$2)`, [
            x.order,
            'Buy from me instead, wa.me/2348031234567',
          ])
        ).message,
      ).toBe('contact_in_comment')
    })
  })
})

describe('pictures', () => {
  const photo = async (c: PoolClient, id: string, slot = 0, version: number | null = null) =>
    svc(
      c,
      async () =>
        (await c.query(`select public.item_photo($1,$2,$3) r`, [id, slot, version])).rows[0].r as {
          v: number
          jpeg: string | null
        } | null,
    )
  const banner = async (c: PoolClient, slug: string, version: number | null = null) =>
    svc(
      c,
      async () =>
        (await c.query(`select public.shop_banner($1,$2) r`, [slug, version])).rows[0].r as {
          v: number
          jpeg: string | null
        } | null,
    )

  it('come only with the right number in the address; a made-up one costs nothing', async () => {
    await withTx(async (c) => {
      const v = await mkVendor(c)
      const p = await mkProduct(c, v.id)
      expect(await photo(c, p)).toBeNull()
      await c.query(`insert into public.product_images (product_id, jpeg) values ($1,$2)`, [
        p,
        PNG(),
      ])
      const now = await photo(c, p)
      expect(Buffer.from(now!.jpeg!, 'base64')).toEqual(PNG())
      expect(await photo(c, p, 0, now!.v)).toEqual(now)
      expect(await photo(c, p, 0, 12345)).toEqual({ v: now!.v, jpeg: null })
      expect(await photo(c, p, 7, now!.v)).toBeNull()

      expect(await banner(c, v.slug)).toBeNull()
      await c.query(`insert into public.vendor_banners (vendor_id, jpeg) values ($1,$2)`, [
        v.id,
        PNG(),
      ])
      const top = await banner(c, v.slug)
      expect(Buffer.from(top!.jpeg!, 'base64')).toEqual(PNG())
      expect(await banner(c, v.slug, 12345)).toEqual({ v: top!.v, jpeg: null })
    })
  })

  it('of hidden items and closed shops are not there, and nobody asks the database for them directly', async () => {
    await withTx(async (c) => {
      const v = await mkVendor(c)
      const p = await mkProduct(c, v.id)
      await c.query(`insert into public.product_images (product_id, jpeg) values ($1,$2)`, [
        p,
        PNG(),
      ])
      await c.query(`insert into public.vendor_banners (vendor_id, jpeg) values ($1,$2)`, [
        v.id,
        PNG(),
      ])
      await c.query(`update public.products set status='archived' where id=$1`, [p])
      expect(await photo(c, p)).toBeNull()
      await c.query(`update public.products set status='active' where id=$1`, [p])
      expect(await photo(c, p)).not.toBeNull()
      await c.query(`update public.vendors set status='suspended' where id=$1`, [v.id])
      expect(await photo(c, p)).toBeNull()
      expect(await banner(c, v.slug)).toBeNull()
      const cust = await createUser(c, 'cust')
      for (const who of [AAL2(cust), null])
        for (const sql of [
          `select public.item_photo('${p}',0,null)`,
          `select public.shop_banner('${v.slug}',null)`,
        ])
          expect((await callFails(c, who, sql)).code).toBe(PRIV_DENIED)
    })
  })
})

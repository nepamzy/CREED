import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  callFails,
  callJson,
  completeDelivery,
  journeyToArrival,
  mkRider,
  proofBegin,
} from './rider-helpers'
import {
  AAL1,
  AAL2,
  PRIV_DENIED,
  addToCart,
  areaId,
  as,
  createUser,
  failure,
  giveRole,
  mkProduct,
  mkVendor,
  pool,
  setSetting,
  svc,
  withTx,
  type Principal,
} from './helpers'

afterAll(async () => {
  await pool.end()
})

const json = async (c: PoolClient, who: Principal, sql: string, params: unknown[] = []) =>
  as(c, who, async () => (await c.query(sql, params)).rows[0].r)

describe('catalogue moderation', () => {
  it('only platform administrators at aal2 can hide or show an item; a reason is required; hidden items vanish and the shop cannot undo it', async () => {
    await withTx(async (c) => {
      const owner = await createUser(c, 'mod-owner')
      const shop = await mkVendor(c, { owner })
      const item = await mkProduct(c, shop.id, { name: 'Moderated thing', price: 200000 })
      const admin = await createUser(c, 'mod-admin')
      await giveRole(c, admin, 'platform_admin')
      const support = await createUser(c, 'mod-support')
      await giveRole(c, support, 'support_agent')
      const hide = (who: Principal, reason: string) =>
        as(c, who, () =>
          failure(c, `select public.admin_set_product_visibility($1, true, $2)`, [item, reason]),
        )
      expect((await hide(AAL2(support.valueOf()), 'a good reason')).code).toBe(PRIV_DENIED)
      expect((await hide(AAL1(admin), 'a good reason')).code).toBe(PRIV_DENIED)
      expect((await hide(AAL2(admin), 'no')).message).toMatch(/reason/)
      await as(c, AAL2(admin), () =>
        c.query(`select public.admin_set_product_visibility($1, true, 'counterfeit listing')`, [
          item,
        ]),
      )
      expect(
        (await c.query(`select status from public.products where id = $1`, [item])).rows[0].status,
      ).toBe('hidden')
      const found = await json(
        c,
        null,
        `select public.browse_products('Moderated thing') -> 'items' r`,
      )
      expect(found).toEqual([])
      // the shop cannot archive it or toggle it back
      expect(
        (await as(c, AAL2(owner), () => failure(c, `select public.product_archive($1)`, [item])))
          .message,
      ).toMatch(/product_hidden/)
      expect(
        (
          await as(c, AAL2(owner), () =>
            failure(c, `select public.product_set_availability($1, true)`, [item]),
          )
        ).message,
      ).toMatch(/product_hidden/)
      // it is audited with the reason
      const a = await c.query(
        `select details from public.audit_events where action = 'product.hidden_by_admin' and entity_id = $1`,
        [item],
      )
      expect(a.rows[0].details.reason).toBe('counterfeit listing')
      // showing again
      await as(c, AAL2(admin), () =>
        c.query(`select public.admin_set_product_visibility($1, false, 'cleared after review')`, [
          item,
        ]),
      )
      expect(
        (await json(c, null, `select public.browse_products('Moderated thing') -> 'items' r`))
          .length,
      ).toBe(1)
      // an archived item is the shop's decision and cannot be hidden
      const archived = await mkProduct(c, shop.id, { status: 'archived' })
      expect(
        (
          await as(c, AAL2(admin), () =>
            failure(c, `select public.admin_set_product_visibility($1, true, 'trying it')`, [
              archived,
            ]),
          )
        ).message,
      ).toMatch(/product_not_active/)
    })
  })
})

describe('user directory and suspension', () => {
  it('is for platform administrators only; suspending needs a reason, refuses yourself and staff, and ends sessions', async () => {
    await withTx(async (c) => {
      const admin = await createUser(c, 'dir-admin')
      await giveRole(c, admin, 'platform_admin')
      const support = await createUser(c, 'dir-support')
      await giveRole(c, support, 'support_agent')
      const target = await createUser(c, 'dir-target', { mfa: false })
      for (const who of [AAL2(support), AAL2(target), AAL1(admin), null] as Principal[]) {
        expect(
          (await as(c, who, () => failure(c, `select public.admin_list_users(null, null, 5, 0)`)))
            .code,
        ).toMatch(/42501|28000/)
      }
      const list = await json(c, AAL2(admin), `select public.admin_list_users($1, null, 5, 0) r`, [
        target.slice(0, 8),
      ])
      expect(list.rows.length).toBeGreaterThanOrEqual(0)
      const detail = await json(c, AAL2(admin), `select public.admin_user_detail($1) r`, [target])
      expect(detail.id).toBe(target)
      expect(detail.suspended).toBe(false)
      expect(
        (
          await c.query(
            `select 1 from public.audit_events where action = 'admin.user_viewed' and entity_id = $1`,
            [target],
          )
        ).rowCount,
      ).toBe(1)
      const suspend = (u: string, s: boolean, r: string) =>
        as(c, AAL2(admin), () =>
          failure(c, `select public.admin_set_user_suspended($1, $2, $3)`, [u, s, r]),
        )
      expect((await suspend(target, true, 'no')).message).toMatch(/reason/)
      expect((await suspend(admin, true, 'testing myself')).message).toMatch(/own account/)
      await c.query(
        `insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), $1, now(), now())`,
        [target],
      )
      await as(c, AAL2(admin), () =>
        c.query(
          `select public.admin_set_user_suspended($1, true, 'repeated abuse of the service')`,
          [target],
        ),
      )
      expect(
        (
          await c.query(
            `select reason, locked_by from app_private.account_locks where user_id = $1`,
            [target],
          )
        ).rows[0],
      ).toEqual({ reason: 'repeated abuse of the service', locked_by: admin })
      expect(
        (await c.query(`select count(*)::int n from auth.sessions where user_id = $1`, [target]))
          .rows[0].n,
      ).toBe(0)
      const listed = await json(
        c,
        AAL2(admin),
        `select public.admin_list_users($1, null, 5, 0) r`,
        [(await c.query('select email from auth.users where id = $1', [target])).rows[0].email],
      )
      expect(listed.rows[0].suspended).toBe(true)
      await as(c, AAL2(admin), () =>
        c.query(`select public.admin_set_user_suspended($1, false, 'appeal accepted')`, [target]),
      )
      expect(
        (await c.query(`select 1 from app_private.account_locks where user_id = $1`, [target]))
          .rowCount,
      ).toBe(0)
      const acts = await c.query(
        `select action from public.audit_events where entity_id = $1 and action in ('user.suspended','user.reinstated') order by id`,
        [target],
      )
      expect(acts.rows.map((r) => r.action)).toEqual(['user.suspended', 'user.reinstated'])
      // somebody of the team is locked at once, without taking the role first, and the other administrators hear about it
      await as(c, AAL2(admin), () =>
        c.query(
          `select public.admin_set_user_suspended($1, true, 'the phone was stolen this morning')`,
          [support],
        ),
      )
      expect((await c.query(`select app_private.account_locked($1) r`, [support])).rows[0].r).toBe(
        true,
      )
      expect(
        (
          await c.query(
            `select level from app_private.guard_incidents where kind = 'team_locked' and subject = $1`,
            [support],
          )
        ).rows,
      ).toEqual([{ level: 'danger' }])
    })
  })
})

describe('the pages Today and Growth', () => {
  it('Today is for staff, with money only for finance and administrators; Growth is for finance and administrators', async () => {
    await withTx(async (c) => {
      const admin = await createUser(c, 'dash-admin')
      await giveRole(c, admin, 'platform_admin')
      const support = await createUser(c, 'dash-support')
      await giveRole(c, support, 'support_agent')
      const finance = await createUser(c, 'dash-fin')
      await giveRole(c, finance, 'finance_admin')
      const customer = await createUser(c, 'dash-cust')
      for (const fn of ['admin_today', 'admin_growth'])
        for (const who of [AAL2(customer), AAL1(admin), null] as Principal[])
          expect(
            (await as(c, who, () => failure(c, `select public.${fn}()`))).code,
            `${fn} ${JSON.stringify(who)}`,
          ).toBe(PRIV_DENIED)
      const sup = await json(c, AAL2(support), `select public.admin_today() r`)
      expect(sup.goal).toBeNull()
      expect(sup.owed_shops_kobo).toBeNull()
      expect(sup.owed_riders_kobo).toBeNull()
      expect(sup.days).toHaveLength(14)
      expect(sup.days.every((d: { sales_kobo: unknown }) => d.sales_kobo === null)).toBe(true)
      const fin = await json(c, AAL2(finance), `select public.admin_today() r`)
      expect(typeof fin.goal.month_sales_kobo).toBe('number')
      expect(typeof fin.owed_shops_kobo).toBe('number')
      expect(
        (await as(c, AAL2(support), () => failure(c, `select public.admin_growth(30)`))).code,
      ).toBe(PRIV_DENIED)
      const rep = await json(c, AAL2(admin), `select public.admin_growth(30) r`)
      expect(rep.days).toBe(30)
      expect(rep.by_day).toHaveLength(30)
      expect(Array.isArray(rep.top_shops)).toBe(true)
      expect((await json(c, AAL2(admin), `select public.admin_growth(1) r`)).days).toBe(7)
      expect((await json(c, AAL2(admin), `select public.admin_growth(5000) r`)).days).toBe(365)
    })
  })
})

describe('saved items and the address book', () => {
  it('saved items belong to the signed-in customer only', async () => {
    await withTx(async (c) => {
      const u = await createUser(c, 'wish-u')
      const other = await createUser(c, 'wish-o')
      const shop = await mkVendor(c)
      const p1 = await mkProduct(c, shop.id)
      expect(await json(c, AAL2(u), `select public.wishlist_toggle($1) r`, [p1])).toBe(true)
      expect((await json(c, AAL2(u), `select public.who_am_i() r`)).saved).toEqual([p1])
      expect((await json(c, AAL2(other), `select public.who_am_i() r`)).saved).toEqual([])
      expect(
        (await json(c, AAL2(u), `select public.wishlist_list() r`)).map(
          (x: { id: string }) => x.id,
        ),
      ).toEqual([p1])
      expect(await json(c, AAL2(u), `select public.wishlist_toggle($1) r`, [p1])).toBe(false)
      expect(
        (await as(c, AAL2(u), () => failure(c, `select public.wishlist_toggle(gen_random_uuid())`)))
          .message,
      ).toMatch(/unknown product/)
      expect(
        (await as(c, AAL2(u), () => failure(c, `select * from public.wishlist_items`))).code,
      ).toBe(PRIV_DENIED)
      expect((await as(c, null, () => failure(c, `select public.wishlist_list()`))).code).toBe(
        PRIV_DENIED,
      )
    })
  })

  it('a place the riders know needs no street: its name is kept, and the order goes to its spot on the map', async () => {
    await withTx(async (c) => {
      const buyer = await createUser(c)
      const area = await areaId(c)
      const at = (await c.query(`select lat, lng from public.areas where id=$1`, [area])).rows[0]
      const spot = (
        await c.query(
          `insert into public.approved_delivery_points (label, instructions, area_id, lat, lng, geofence_radius_m, is_synthetic)
           values ('Hostel (a)', 'Ask the porter', $1, $2, $3, 60, false) returning id`,
          [area, at.lat + 0.01, at.lng],
        )
      ).rows[0].id as string
      const SAVE = `select public.address_save(null,$1,$2,$3,$4,null,null,null,null,null,$5) r`
      for (const street of [null, '', '  ', 'ab'])
        expect(
          (await callFails(c, AAL2(buyer), SAVE, ['Home', area, null, street, false])).message,
        ).toMatch(/invalid_street/)
      const save = (label: string, street: string | null, first: boolean) =>
        callJson(c, AAL2(buyer), SAVE, [label, area, spot, street, first])
      const id = await save('School', null, true)
      await save('Room', '12', false)
      const list = await callJson(c, AAL2(buyer), `select public.address_list() r`, [])
      expect(list.map((a: { street: string; spot: string }) => [a.street, a.spot])).toEqual([
        ['Hostel (a)', 'Hostel (a)'],
        ['12', 'Hostel (a)'],
      ])
      await mkRider(c)
      const v = await mkVendor(c)
      await addToCart(c, AAL2(buyer), await mkProduct(c, v.id, { price: 200000 }))
      await setSetting(c, 'ordering_open', true)
      const placed = await callJson(
        c,
        AAL2(buyer),
        `select public.create_orders($1::jsonb, $2, $3) r`,
        [JSON.stringify({ [v.id]: 'delivery' }), id, `key-${randomUUID()}`],
      )
      const to = await c.query(
        `select street, spot, instructions, kind, lat, lng from public.order_destinations where order_id = $1`,
        [placed.orders[0].id],
      )
      expect(to.rows).toEqual([
        {
          street: 'Hostel (a)',
          spot: 'Hostel (a)',
          instructions: 'Ask the porter',
          kind: 'spot',
          lat: at.lat + 0.01,
          lng: at.lng,
        },
      ])
    })
  })

  it('addresses: the first is the usual one, one usual one at a time, ten at most, nobody else’s, and only where Creed delivers', async () => {
    await withTx(async (c) => {
      const u = await createUser(c, 'addr-u')
      const other = await createUser(c, 'addr-o')
      const area = await areaId(c)
      const middle = (await c.query(`select lat, lng from public.areas where id=$1`, [area]))
        .rows[0]
      type A = { id: string; is_default: boolean; label: string }
      const SAVE = `select public.address_save($1,$2,$3,null,$4,null,'Ada',null,$5,$6,$7) r`
      const save = (
        id: string | null,
        label: string,
        o: { street?: string; def?: boolean; area?: string; lat?: number; lng?: number } = {},
      ) => [
        id,
        label,
        o.area ?? area,
        o.street ?? '12 Test Close',
        o.lat ?? null,
        o.lng ?? null,
        o.def ?? false,
      ]
      const ok = (args: unknown[]) => json(c, AAL2(u), SAVE, args) as Promise<string>
      const no = async (args: unknown[], who = u) =>
        (await as(c, AAL2(who), () => failure(c, SAVE, args))).message
      const list = async () => (await json(c, AAL2(u), `select public.address_list() r`)) as A[]
      const usual = async () => (await list()).filter((x) => x.is_default).map((x) => x.label)

      const home = await ok(save(null, 'Home'))
      expect(await usual()).toEqual(['Home']) // the first one, asked for or not
      const work = await ok(save(null, 'Work', { def: true, lat: middle.lat, lng: middle.lng }))
      expect(await usual()).toEqual(['Work'])

      expect(await no(save(null, 'X'))).toMatch(/invalid_label/)
      expect(await no(save(null, 'Gate', { street: ' ' }))).toMatch(/invalid_street/)
      expect(await no(save(null, 'Mars', { area: crypto.randomUUID() }))).toMatch(/unknown_area/)
      expect(await no(save(null, 'Half', { lat: middle.lat }))).toMatch(/invalid_pin/)
      // a pin far from the chosen area would make the delivery price wrong
      expect(await no(save(null, 'Far', { lat: middle.lat + 1, lng: middle.lng }))).toMatch(
        /pin_outside_area/,
      )
      // somebody else's address can be neither changed nor removed
      expect(await no(save(home, 'Mine now'), other)).toMatch(/unknown address/)
      expect(
        (await as(c, AAL2(other), () => failure(c, `select public.address_delete($1)`, [home])))
          .message,
      ).toMatch(/unknown address/)
      expect(await json(c, AAL2(other), `select public.address_list() r`)).toEqual([])

      for (let i = 3; i <= 10; i++) await ok(save(null, `Place ${i}`))
      expect(await no(save(null, 'Eleventh'))).toMatch(/too_many_addresses/)
      // removing the usual one makes the oldest one the usual one (here all of them were written in the same moment)
      await c.query(
        `update public.customer_addresses set created_at = now() - interval '1 day' where id = $1`,
        [home],
      )
      await as(c, AAL2(u), () => c.query(`select public.address_delete($1)`, [work]))
      expect(await usual()).toEqual(['Home'])
    })
  })
})

describe('contact messages', () => {
  it('are written only by the service role and read and triaged only by support staff, with an audit record', async () => {
    await withTx(async (c) => {
      const support = await createUser(c, 'msg-support')
      await giveRole(c, support, 'support_agent')
      const customer = await createUser(c, 'msg-cust')
      const id = (
        await svc(c, () =>
          c.query(
            `insert into public.contact_messages (name, email, subject, message) values ('Ada', 'ada@example.test', 'Hello there', 'A message with enough words.') returning id`,
          ),
        )
      ).rows[0].id as string
      expect(
        (
          await as(c, AAL2(customer), () =>
            failure(
              c,
              `insert into public.contact_messages (name, email, subject, message) values ('x','x@example.test','sub','long enough message')`,
            ),
          )
        ).code,
      ).toBe(PRIV_DENIED)
      expect(
        (await as(c, null, () => failure(c, `select * from public.contact_messages`))).code,
      ).toBe(PRIV_DENIED)
      expect(
        (
          await as(c, AAL2(customer), () =>
            failure(c, `select public.staff_list_contact_messages(null, 5, 0)`),
          )
        ).code,
      ).toBe(PRIV_DENIED)
      const list = await json(
        c,
        AAL2(support),
        `select public.staff_list_contact_messages('new', 50, 0) r`,
      )
      expect(list.rows.some((m: { id: string }) => m.id === id)).toBe(true)
      await as(c, AAL2(support), () =>
        c.query(`select public.staff_set_contact_message_status($1, 'closed')`, [id]),
      )
      expect(
        (await c.query(`select status from public.contact_messages where id = $1`, [id])).rows[0]
          .status,
      ).toBe('closed')
      expect(
        (
          await c.query(
            `select 1 from public.audit_events where action = 'contact.status_changed' and entity_id = $1`,
            [id],
          )
        ).rowCount,
      ).toBe(1)
      expect(
        (
          await as(c, AAL2(support), () =>
            failure(c, `select public.staff_set_contact_message_status($1, 'deleted')`, [id]),
          )
        ).message,
      ).toMatch(/invalid status/)
    })
  })
})

describe('account erasure also clears wishes, addresses and messages', () => {
  it('removes them and anonymises the account holder’s contact messages without breaking the erasure', async () => {
    await withTx(async (c) => {
      const admin = await createUser(c, 'er-admin')
      await giveRole(c, admin, 'platform_admin')
      const victim = await createUser(c, 'er-victim')
      const shop = await mkVendor(c)
      const item = await mkProduct(c, shop.id)
      await json(c, AAL2(victim), `select public.wishlist_toggle($1) r`, [item])
      await json(
        c,
        AAL2(victim),
        `select public.address_save(null, 'Home', $1, null, '12 Erasure Close', null, null, null, null, null, true) r`,
        [await areaId(c)],
      )
      await svc(c, () =>
        c.query(
          `insert into public.contact_messages (user_id, name, email, subject, message)
           values ($1, 'Victim Person', 'victim@example.test', 'My question', 'A real message with enough words in it.')`,
          [victim],
        ),
      )
      const r = await json(
        c,
        AAL2(admin),
        `select public.admin_erase_account($1, 'Requested by the account holder', null) r`,
        [victim],
      )
      expect(r.erased).toBe(true)
      const count = async (sql: string) => Number((await c.query(sql, [victim])).rows[0].n)
      expect(await count(`select count(*) n from public.wishlist_items where user_id = $1`)).toBe(0)
      expect(
        await count(`select count(*) n from public.customer_addresses where user_id = $1`),
      ).toBe(0)
      const m = await c.query(
        `select name, email, subject, message, user_id from public.contact_messages where email like 'erased@%'`,
      )
      expect(m.rowCount).toBe(1)
      expect(m.rows[0].name).toBe('Erased')
      expect(m.rows[0].user_id).toBeNull()
      expect(JSON.stringify(m.rows)).not.toMatch(/Victim|victim@|My question|real message/)
    })
  })
})

describe('rider delivery history', () => {
  it('shows a rider only their own finished assignments, and nobody else can call it', async () => {
    await withTx(async (c) => {
      const d = await journeyToArrival(c)
      const { token } = await proofBegin(c, AAL2(d.cust), d.order)
      await completeDelivery(c, AAL2(d.cust), d.order, token)
      const other = await mkRider(c)
      const mine = await callJson(c, AAL2(d.r.id), `select public.rider_delivery_history() as r`)
      expect(mine.completed).toBe(1)
      expect(mine.rows).toHaveLength(1)
      expect(mine.rows[0].status).toBe('completed')
      expect(mine.rows[0].order_number).toBeTruthy()
      expect(mine.rows[0].earned_kobo).toBeGreaterThan(0)
      expect(JSON.stringify(mine)).not.toMatch(/account_number|bank_name|email/)
      const theirs = await callJson(
        c,
        AAL2(other.id),
        `select public.rider_delivery_history() as r`,
      )
      expect(theirs.rows).toHaveLength(0)
      expect((await callFails(c, null, `select public.rider_delivery_history()`)).code).toBe(
        PRIV_DENIED,
      )
      const cust = await createUser(c, 'cust')
      expect((await callFails(c, AAL2(cust), `select public.rider_delivery_history()`)).code).toBe(
        PRIV_DENIED,
      )
    })
  })
})

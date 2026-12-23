import { afterAll, describe, expect, it } from 'vitest'
import {
  AAL1,
  AAL2,
  PNG,
  PRIV_DENIED,
  as,
  createUser,
  failure,
  giveRole,
  pool,
  svc,
  withTx,
} from './helpers'
import { paidOrder, paystackSays, sendBack, staff } from './refund-helpers'
import { completeDelivery, isoTx, journeyToArrival, proofBegin } from './rider-helpers'
import {
  FORBIDDEN_IN_NOTIFICATION,
  act,
  callJson,
  countRows,
  notesOf,
  paidPickup,
  titlesOf,
} from './notif-helpers'

afterAll(async () => {
  await pool.end()
})

describe('notifications are written with the event, once, and say very little', () => {
  it('a pickup order produces one short notice per step for the customer (and the shop is told about new orders)', async () => {
    await withTx(async (c) => {
      const o = await paidPickup(c)
      expect(await titlesOf(c, o.cust)).toEqual(['Your order is placed'])
      expect(await titlesOf(c, o.owner)).toEqual(['New order'])
      expect((await notesOf(c, o.owner))[0]!.body).toMatch(
        /^CRD-\d{6} for ₦1,500 is waiting for you\. It is paid\./,
      )
      await act(c, o.owner, o.order, 'accept')
      await act(c, o.owner, o.order, 'start_preparing')
      await act(c, o.owner, o.order, 'mark_ready')
      expect((await titlesOf(c, o.cust)).sort()).toEqual([
        'Your order is being packed',
        'Your order is placed',
        'Your order is ready',
      ])
      for (const n of await notesOf(c, o.cust)) {
        expect(n.link).toBe(`/orders/${o.order}`)
        expect(`${n.title} ${n.body}`).not.toMatch(FORBIDDEN_IN_NOTIFICATION)
        expect(n.kind).toBe('order')
      }
      // the pickup code is shown only on the order page, never in a notification
      expect((await notesOf(c, o.cust)).some((n) => /[0-9A-F]{8}/.test(n.body + n.title))).toBe(
        false,
      )
    })
  })

  it('a delivery tells the customer when the rider arrives and when it is complete, without names or places', async () => {
    await isoTx(async (c) => {
      const x = await journeyToArrival(c)
      const { token } = await proofBegin(c, AAL2(x.cust), x.order)
      await completeDelivery(c, AAL2(x.cust), x.order, token, PNG())
      expect((await titlesOf(c, x.cust)).sort()).toEqual([
        'A rider will bring your order',
        'Delivered and signed for',
        'Your order is being packed',
        'Your order is on its way', // once, although collecting and leaving are two steps
        'Your order is placed',
        'Your rider is here',
      ])
      for (const n of await notesOf(c, x.cust))
        expect(`${n.title} ${n.body}`).not.toMatch(FORBIDDEN_IN_NOTIFICATION)
      // the rider has no notifications about the customer's order, and nothing was sent about the proof token
      expect(await titlesOf(c, x.r.id)).toEqual([])
      expect(
        await countRows(
          c,
          `select count(*)::int n from public.notifications where body ilike '%token%' or title ilike '%token%'`,
        ),
      ).toBe(0)
    })
  })

  it('the same event never creates a second message', async () => {
    await withTx(async (c) => {
      const u = await createUser(c, 'u')
      const send = () =>
        c.query(
          `select app_private.notify($1,'order','Your order is placed','Open your order.','/orders/x1','dup-key-1')`,
          [u],
        )
      await send()
      await send()
      expect(
        await countRows(c, `select count(*)::int n from public.notifications where user_id=$1`, [
          u,
        ]),
      ).toBe(1)
    })
  })

  it('a failed or rolled-back step creates no notification; a notification that cannot be written does not stop the step', async () => {
    await withTx(async (c) => {
      const o = await paidPickup(c)
      const before = await countRows(
        c,
        `select count(*)::int n from public.notifications where user_id=$1`,
        [o.cust],
      )
      // an impossible transition fails, so nothing new is announced
      const e = await as(c, AAL2(o.owner), () =>
        failure(c, `select public.vendor_transition_order($1,'mark_ready',null)`, [o.order]),
      )
      expect(e.message).toMatch(/invalid_transition/)
      expect(
        await countRows(c, `select count(*)::int n from public.notifications where user_id=$1`, [
          o.cust,
        ]),
      ).toBe(before)
      // now make EVERY notification insert fail and prove the order step still succeeds and the failure is recorded
      await c.query(
        `create function pg_temp.boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$`,
      )
      await c.query(
        `create trigger boom before insert on public.notifications for each row execute function pg_temp.boom()`,
      )
      const errs = await countRows(c, `select count(*)::int n from public.notification_errors`)
      expect(await act(c, o.owner, o.order, 'accept')).toBe('PREPARING')
      await c.query(`drop trigger boom on public.notifications`)
      expect(
        await countRows(c, `select (status='PREPARING')::int as n from public.orders where id=$1`, [
          o.order,
        ]),
      ).toBe(1)
      expect(
        await countRows(c, `select count(*)::int n from public.notification_errors`),
      ).toBeGreaterThan(errs)
      expect(await titlesOf(c, o.cust)).not.toContain('Your order is being packed')
    })
  })
})

describe('refund, return and report notices', () => {
  it('in a big team everybody hears, not only the first fifty', async () => {
    await withTx(async (c) => {
      const team: string[] = []
      for (let i = 0; i < 55; i++) team.push(await staff(c, 'finance_admin'))
      await c.query(
        `select app_private.notify_roles(array['finance_admin']::public.app_role[], 'Big team', 'For everybody.', '/admin', $1)`,
        [`team:${team[0]}`],
      )
      const { rows } = await c.query(
        `select count(distinct user_id)::int n from public.notifications where title = 'Big team' and user_id = any ($1)`,
        [team],
      )
      expect(rows[0].n).toBe(55)
    })
  })

  it('the customer hears about their money when it left, with the amount; the team hears when Paystack is unsure', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const fin = await staff(c, 'finance_admin')
      const colleague = await staff(c, 'finance_admin')
      const before = (await titlesOf(c, o.cust)).length
      const r = await sendBack(c, fin, o.order, { amount: 150000 })
      const lost = await sendBack(c, fin, o.order, { amount: 50000 })
      expect((await titlesOf(c, o.cust)).length).toBe(before) // nothing until Paystack answers
      await paystackSays(c, r.id, 'succeeded')
      const news = (await notesOf(c, o.cust)).filter((n) => n.kind === 'refund')
      expect(news).toHaveLength(1)
      expect(news[0]).toMatchObject({ title: 'Your money was sent back' })
      expect(news[0]!.body).toMatch(/^₦1,500 for order CRD-\d{6} has left us/)
      await paystackSays(c, lost.id, 'unknown')
      expect((await notesOf(c, colleague)).length).toBeGreaterThan(0)
      for (const n of [...(await notesOf(c, o.cust)), ...(await notesOf(c, colleague))])
        expect(`${n.title} ${n.body}`).not.toMatch(FORBIDDEN_IN_NOTIFICATION)
    })
  })

  it('a new report alerts support; support actions and PUBLIC messages reach the reporter, internal notes do not', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const sup = await staff(c, 'support_agent')
      const k = (await callJson(
        c,
        AAL2(o.cust),
        `select public.open_support_case($1,'missing_item','The drink was missing from the bag',$2) r`,
        [o.order, 'nk-case-12345'],
      )) as { id: string }
      expect(await titlesOf(c, sup)).toContain('New report')
      await callJson(c, AAL2(sup), `select public.case_start_review($1) r`, [k.id])
      await callJson(
        c,
        AAL2(sup),
        `select public.case_add_statement($1,'Public note for the customer',false) r`,
        [k.id],
      )
      const before = (await notesOf(c, o.cust)).length
      await callJson(
        c,
        AAL2(sup),
        `select public.case_add_statement($1,'Internal note, staff only',true) r`,
        [k.id],
      )
      expect((await notesOf(c, o.cust)).length).toBe(before)
      await callJson(
        c,
        AAL2(sup),
        `select public.case_decide($1,'no_action','No evidence of a problem here') r`,
        [k.id],
      )
      expect(await titlesOf(c, o.cust)).toEqual(
        expect.arrayContaining([
          'We are looking at your report',
          'Creed wrote to you',
          'We have an answer for you',
        ]),
      )
      const answer = (await notesOf(c, o.cust)).find((n) => n.title === 'We have an answer for you')
      expect(answer).toMatchObject({
        body: 'No evidence of a problem here',
        link: `/cases/${k.id}`,
      })
      for (const n of await notesOf(c, o.cust)) {
        expect(`${n.title} ${n.body}`).not.toMatch(FORBIDDEN_IN_NOTIFICATION)
        expect(`${n.title} ${n.body}`).not.toMatch(/Internal|staff only|drink/i)
      }
    })
  })

  it('return decisions notify the customer, and the shop when a return is approved', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const sup = await staff(c, 'support_agent')
      const ret = (await callJson(
        c,
        AAL2(o.cust),
        `select public.customer_request_return($1,$2::jsonb,'It arrived damaged',$3) r`,
        [o.order, JSON.stringify([{ order_item_id: o.items[0]!.id, quantity: 1 }]), 'nk-ret-12345'],
      )) as { id: string }
      await callJson(
        c,
        AAL2(sup),
        `select public.staff_decide_return($1,'approve','Damage reported and accepted') r`,
        [ret.id],
      )
      expect(await titlesOf(c, o.cust)).toContain('You can bring it back')
      expect(await titlesOf(c, o.owner)).toContain('A customer is bringing something back')
    })
  })
})

describe('only the owner can read, mark or manage notifications', () => {
  it("customers see only their own; marking another person's notice changes nothing; aal1, anonymous and direct writes are refused", async () => {
    await withTx(async (c) => {
      const a = await paidPickup(c)
      const b = await paidPickup(c)
      const mine = await callJson(c, AAL2(a.cust), `select public.list_my_notifications() r`)
      expect(mine.unread).toBe(1)
      expect(mine.items).toHaveLength(1)
      const theirId = (
        await c.query(`select id from public.notifications where user_id=$1`, [b.cust])
      ).rows[0].id as string
      // read through the table: own rows only
      const seen = await as(c, AAL2(a.cust), async () =>
        (await c.query(`select user_id from public.notifications`)).rows.map((r) => r.user_id),
      )
      expect(seen.every((u) => u === a.cust)).toBe(true)
      // marking someone else's id touches zero rows and leaves it unread
      expect(
        await callJson(c, AAL2(a.cust), `select public.notification_mark_read($1) r`, [theirId]),
      ).toBe(0)
      expect(
        await countRows(
          c,
          `select count(*)::int n from public.notifications where id=$1 and read_at is null`,
          [theirId],
        ),
      ).toBe(1)
      for (const sql of [
        `update public.notifications set read_at=now()`,
        `delete from public.notifications`,
        `insert into public.notifications (user_id,kind,title,body,event_key) values ('${a.cust}','order','Fake','Fake notice','x-fake-1')`,
      ]) {
        expect((await as(c, AAL2(a.cust), () => failure(c, sql))).code).toBe(PRIV_DENIED)
      }
      for (const who of [AAL1(a.cust), null]) {
        const e = await as(c, who, () => failure(c, `select public.list_my_notifications()`))
        expect(['42501', '28000']).toContain(e.code)
      }
      // marking my own works, and the unread count follows
      expect(await callJson(c, AAL2(a.cust), `select public.notification_mark_read() r`)).toBe(1)
      expect(
        (await callJson(c, AAL2(a.cust), `select public.list_my_notifications(20,0,true) r`)).items,
      ).toHaveLength(0)
    })
  })

  it('pages are bounded: page size is clamped, offsets work, unread filter works', async () => {
    await withTx(async (c) => {
      const u = await createUser(c, 'u')
      for (let i = 0; i < 60; i++)
        await c.query(
          `select app_private.notify($1,'order','Order update','Open your order.','/orders/x','bulk-${i}')`,
          [u],
        )
      const page = (limit: number, offset: number) =>
        callJson(c, AAL2(u), `select public.list_my_notifications($1,$2) r`, [limit, offset])
      expect((await page(1000, 0)).items).toHaveLength(50) // clamped
      expect((await page(0, 0)).items).toHaveLength(1) // at least one
      expect((await page(20, 50)).items).toHaveLength(10)
      expect((await page(20, 60)).items).toHaveLength(0)
      expect((await page(20, -5)).items).toHaveLength(20) // negative offset treated as 0
      expect((await page(20, 0)).unread).toBe(60)
    })
  })
})

describe('preferences', () => {
  it('emails are on until somebody turns them off; the message in the app always arrives', async () => {
    await withTx(async (c) => {
      // park older messages, so that only the ones of this test are in play
      await c.query(
        `insert into public.notification_dispatch (notification_id, email_status, push_status, done_at)
           select id, 'skipped', 'skipped', now() from public.notifications n
            where not exists (select 1 from public.notification_dispatch d where d.notification_id = n.id)`,
      )
      const u = await createUser(c, 'u')
      const send = (key: string, mail: boolean | null) =>
        c.query(
          `select app_private.notify($1,'order','Your order is ready','Open your order.','/orders/x',$2,$3)`,
          [u, key, mail],
        )
      const email = async () =>
        Object.fromEntries(
          (
            (
              await svc(
                c,
                async () => (await c.query(`select public.dispatch_claim(50) r`)).rows[0],
              )
            ).r as { user_id: string; id: string; email_status: string }[]
          )
            .filter((x) => x.user_id === u)
            .map((x) => [x.id, x.email_status]),
        )
      const id = async (key: string) =>
        (
          await c.query(`select id from public.notifications where user_id=$1 and event_key=$2`, [
            u,
            key,
          ])
        ).rows[0].id as string
      const prefs = () =>
        callJson(c, AAL2(u), `select public.get_notification_preferences() r`) as Promise<{
          email_enabled: boolean
          saved: boolean
        }>
      expect(await prefs()).toMatchObject({ email_enabled: true, saved: false })
      await send('on-1', true)
      await send('small-step', null) // small steps of an order are not worth an email
      const first = await email()
      expect(first[await id('on-1')]).toBe('pending')
      expect(first[await id('small-step')]).toBe('skipped')

      await callJson(c, AAL2(u), `select public.set_notification_preference(false) r`)
      expect(await prefs()).toMatchObject({ email_enabled: false, saved: true })
      await send('off-1', true)
      expect((await email())[await id('off-1')]).toBe('skipped')
      expect(await notesOf(c, u)).toHaveLength(3)
      expect(
        await countRows(
          c,
          `select count(*)::int n from public.audit_events where action='notification.preference_changed' and entity_id=$1`,
          [u],
        ),
      ).toBe(1)
      expect(
        (await as(c, AAL2(u), () => failure(c, `select public.set_notification_preference(null)`)))
          .message,
      ).toMatch(/invalid value/)
      const other = await createUser(c, 'o')
      expect(
        (await callJson(c, AAL2(other), `select public.get_notification_preferences() r`))
          .email_enabled,
      ).toBe(true)
      expect(
        (await as(c, AAL1(u), () => failure(c, `select public.set_notification_preference(true)`)))
          .code,
      ).toBe(PRIV_DENIED)
    })
  })
})

describe('messages that could not be sent', () => {
  it('an administrator sees them, and can send one again; nobody else', async () => {
    await withTx(async (c) => {
      const admin = await staff(c, 'platform_admin')
      const support = await staff(c, 'support_agent')
      const u = await createUser(c, 'u')
      await c.query(
        `select app_private.notify($1,'order','Your order is ready','Open your order.','/orders/x','lost-1',true)`,
        [u],
      )
      const id = (await c.query(`select id from public.notifications where user_id=$1`, [u]))
        .rows[0].id as string
      await c.query(
        `insert into public.notification_dispatch (notification_id, attempts, email_status, push_status, last_error, done_at)
           values ($1, 3, 'failed', 'sent', 'the mail service said no', now())`,
        [id],
      )
      const list = () =>
        callJson(c, AAL2(admin), `select public.admin_failed_messages() r`) as Promise<
          { id: string; how: string }[]
        >
      expect((await list()).find((x) => x.id === id)).toMatchObject({ how: 'email' })
      for (const who of [AAL2(support), AAL2(u), AAL1(admin), null])
        for (const sql of [
          `select public.admin_failed_messages()`,
          `select public.admin_retry_message('${id}')`,
        ])
          expect((await as(c, who, () => failure(c, sql))).code, sql).toBe(PRIV_DENIED)
      const again = `select public.admin_retry_message($1) r`
      await callJson(c, AAL2(admin), again, [id])
      expect((await list()).some((x) => x.id === id)).toBe(false)
      // only the part that failed goes out again
      const claimed = (await svc(
        c,
        async () => (await c.query(`select public.dispatch_claim(50) r`)).rows[0].r,
      )) as { id: string; email_status: string; push_status: string }[]
      expect(claimed.find((x) => x.id === id)).toMatchObject({
        email_status: 'pending',
        push_status: 'sent',
      })
      expect((await as(c, AAL2(admin), () => failure(c, again, [id]))).message).toMatch(
        /unknown notification/,
      )
      expect(
        await countRows(
          c,
          `select count(*)::int n from public.audit_events where action='message.sent_again' and entity_id=$1`,
          [id],
        ),
      ).toBe(1)
    })
  })
})

describe('sanity: the service role can still run the earlier jobs', () => {
  it('expire_unpaid_orders and purge_location_data remain service-only', async () => {
    await withTx(async (c) => {
      const u = await createUser(c, 'u')
      await giveRole(c, u, 'customer')
      for (const sql of [
        `select public.expire_unpaid_orders()`,
        `select public.purge_location_data()`,
      ]) {
        expect((await as(c, AAL2(u), () => failure(c, sql))).code).toBe(PRIV_DENIED)
        const r = await svc(c, async () => (await c.query(sql)).rowCount)
        expect(r).toBe(1)
      }
    })
  })
})

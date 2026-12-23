import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  AAL1,
  AAL2,
  PRIV_DENIED,
  as,
  createUser,
  failure,
  giveRole,
  pool,
  withTx,
  type Principal,
} from './helpers'
import { rider } from './rider-helpers'
import {
  SEND_BACK,
  callFails,
  callJson,
  orderStatusOf,
  paidOrder,
  paystackSays,
  refundRow,
  refunded,
  sendBack,
  sendBackArgs,
  staff,
  type Back,
} from './refund-helpers'

/**
 * Money that goes back. The money team presses one button (`staff_refund`): the amount is worked out by the database, never
 * more than what came in, and the ledger only changes when Paystack says that the money arrived.
 */
afterAll(async () => {
  await pool.end()
})

const refuses = (c: PoolClient, who: Principal, order: string, o: Back = {}) =>
  callFails(c, who, SEND_BACK, sendBackArgs(order, o))
const events = async (c: PoolClient, refund: string) =>
  (
    await c.query(
      `select action, to_status from public.refund_events where refund_id=$1 order by id`,
      [refund],
    )
  ).rows.map((r) => `${r.action}:${r.to_status}`)
const paidOut = async (c: PoolClient, order: string) =>
  Number(
    (
      await c.query(
        `select coalesce(sum(amount_kobo),0) n from public.ledger_entries where order_id=$1 and entry_type='refund_paid'`,
        [order],
      )
    ).rows[0].n,
  )

describe('how much goes back', () => {
  it('everything: the amount comes from the ledger; the order and the books change only when Paystack confirms', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const fin = await staff(c, 'finance_admin')
      const r = await sendBack(c, fin, o.order)
      expect(r).toMatchObject({ status: 'processing', amount_kobo: o.received, replayed: false })
      expect(r.reference).toMatch(/^CRG-/)
      expect(await orderStatusOf(c, o.order)).toBe('COMPLETED')
      expect(await paidOut(c, o.order)).toBe(0)
      expect(await refundRow(c, r.id)).toMatchObject({
        source: 'staff',
        carried_by: 'shop',
        provider_mode: 'paystack_test',
        requested_by: fin,
        executed_by: fin,
      })
      expect(await paystackSays(c, r.id, 'succeeded', 'RF-1')).toMatchObject({
        ok: true,
        status: 'succeeded',
      })
      expect(await orderStatusOf(c, o.order)).toBe('REFUNDED')
      expect(await paidOut(c, o.order)).toBe(o.received)
      // the same news twice changes nothing
      expect(await paystackSays(c, r.id, 'succeeded', 'RF-1')).toMatchObject({ replayed: true })
      expect(await paidOut(c, o.order)).toBe(o.received)
      expect(await events(c, r.id)).toEqual([
        'requested:requested',
        'staff_started:processing',
        'succeeded:succeeded',
      ])
      const log = await c.query(
        `select 1 from public.audit_events where action='refund.sent' and entity_id=$1 and actor_id=$2`,
        [o.order, fin],
      )
      expect(log.rowCount).toBe(1)
    })
  })

  it('some items: worked out from the lines of the order; a discount and credit are shared over the items', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const mid = o.items.find((i) => i.unit_price_kobo === 150000)!
      const r = await sendBack(c, await staff(c, 'finance_admin'), o.order, {
        items: [{ order_item_id: mid.id, quantity: 1 }],
      })
      expect(r.amount_kobo).toBe(150000)
      await paystackSays(c, r.id, 'succeeded')
      expect(await orderStatusOf(c, o.order)).toBe('PARTIALLY_REFUNDED')

      const d = await paidOrder(c, { discountKobo: 30000 }) // 10% off everything
      const dMid = d.items.find((i) => i.unit_price_kobo === 150000)!
      expect(
        (
          await sendBack(c, await staff(c, 'finance_admin'), d.order, {
            items: [{ order_item_id: dMid.id, quantity: 1 }],
          })
        ).amount_kobo,
      ).toBe(135000)
    })
  })

  it('never more than what came in, whether by items, by amount or in several steps', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const other = await paidOrder(c)
      const fin = await staff(c, 'finance_admin')
      const [small, , big] = o.items
      for (const [bad, message] of [
        [{ amount: o.received + 1 }, /refund_exceeds_received/],
        [{ amount: 0 }, /refund_exceeds_received/],
        [{ amount: -5 }, /refund_exceeds_received/],
        [{ items: [{ order_item_id: small!.id, quantity: 9 }] }, /refund_exceeds_received/],
        [{ items: [{ order_item_id: small!.id, quantity: 0 }] }, /refund_invalid_item/],
        [{ items: [{ order_item_id: other.items[0]!.id, quantity: 1 }] }, /refund_invalid_item/],
        [{ items: [{ order_item_id: 'nonsense', quantity: 1 }] }, /refund_invalid_item/],
      ] as [Back, RegExp][])
        expect((await refuses(c, AAL2(fin), o.order, bad)).message, JSON.stringify(bad)).toMatch(
          message,
        )
      await sendBack(c, fin, o.order, { amount: o.received - 10 })
      expect((await refuses(c, AAL2(fin), o.order, { amount: 11 })).message).toMatch(
        /refund_exceeds_received/,
      )
      expect(
        (
          await refuses(c, AAL2(fin), o.order, {
            items: [{ order_item_id: big!.id, quantity: 1 }],
          })
        ).message,
      ).toMatch(/refund_exceeds_received/)
      expect((await sendBack(c, fin, o.order)).amount_kobo).toBe(10) // "everything" is what is left
      expect((await refuses(c, AAL2(fin), o.order)).message).toMatch(/nothing_to_refund/)
    })
  })

  it('a refund that failed at Paystack can be sent again; one that arrived cannot', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const fin = await staff(c, 'finance_admin')
      const first = await sendBack(c, fin, o.order)
      expect((await refuses(c, AAL2(fin), o.order)).message).toMatch(/nothing_to_refund/)
      await paystackSays(c, first.id, 'failed')
      expect(await orderStatusOf(c, o.order)).toBe('COMPLETED')
      const second = await sendBack(c, fin, o.order)
      expect(second.amount_kobo).toBe(o.received)
      await paystackSays(c, second.id, 'succeeded')
      expect((await refuses(c, AAL2(fin), o.order)).message).toMatch(/nothing_to_refund/)
      expect(await paidOut(c, o.order)).toBe(o.received)
    })
  })

  it('the same form sent twice sends the money once; its key cannot be used for another order', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const other = await paidOrder(c)
      const fin = await staff(c, 'finance_admin')
      const a = await sendBack(c, fin, o.order, { amount: 5000, key: 'one-form-only' })
      const b = await sendBack(c, fin, o.order, { amount: 5000, key: 'one-form-only' })
      expect(b).toMatchObject({ id: a.id, replayed: true })
      expect(
        (await refuses(c, AAL2(fin), other.order, { amount: 5000, key: 'one-form-only' })).message,
      ).toMatch(/idempotency_conflict/)
      expect((await refuses(c, AAL2(fin), o.order, { key: 'short' })).message).toMatch(
        /invalid_key/,
      )
    })
  })

  it('an order that was paid twice: each refund goes to a payment that still holds enough', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const fin = await staff(c, 'finance_admin')
      // the customer paid again by mistake: the second payment is real money too
      const t = (
        await c.query(
          `insert into public.payment_transactions (order_id, provider, reference, amount_kobo, currency, status, succeeded_at)
             select order_id, provider, 'CRG-TWICE-0001', amount_kobo, currency, 'succeeded', now() + interval '1 minute' from public.payment_transactions where order_id=$1 limit 1 returning id, amount_kobo`,
          [o.order],
        )
      ).rows[0]
      await c.query(
        `insert into public.ledger_entries (order_id, transaction_id, entry_type, amount_kobo) values ($1,$2,'payment_received',$3)`,
        [o.order, t.id, o.received],
      )
      const both = await refuses(c, AAL2(fin), o.order) // 2 x the price does not fit in one payment
      expect(both.message).toMatch(/refund_in_two_parts/)
      const a = await sendBack(c, fin, o.order, { amount: o.received })
      const b = await sendBack(c, fin, o.order, { amount: o.received })
      expect(new Set([a.reference, b.reference]).size).toBe(2)
    })
  })
})

describe('who may do it, and how', () => {
  it('only the money team, with their second step done; never for their own order', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const fin = await staff(c, 'finance_admin')
      const support = await staff(c, 'support_agent')
      const rid = await createUser(c, 'rider')
      await giveRole(c, rid, 'rider')
      const stranger = await createUser(c, 'stranger')
      for (const who of [
        AAL2(o.cust),
        AAL2(o.owner),
        AAL2(support),
        AAL2(stranger),
        rider(rid),
        AAL1(fin),
        null,
      ])
        expect((await refuses(c, who, o.order)).code).toBe(PRIV_DENIED)
      await giveRole(c, o.cust, 'finance_admin')
      expect((await refuses(c, AAL2(o.cust), o.order)).message).toMatch(/cannot refund yourself/)
      const admin = await staff(c, 'platform_admin')
      expect((await sendBack(c, admin, o.order, { amount: 100 })).status).toBe('processing')
    })
  })

  it('needs a reason, somebody who carries it, a real payment provider and a known order', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const fin = await staff(c, 'finance_admin')
      expect((await refuses(c, AAL2(fin), o.order, { reason: 'no' })).message).toMatch(/reason/)
      expect((await refuses(c, AAL2(fin), o.order, { by: 'nobody' })).message).toMatch(
        /invalid_choice/,
      )
      for (const mode of ['none', 'fake', ''])
        expect((await refuses(c, AAL2(fin), o.order, { mode })).message, mode).toMatch(
          /provider_not_enabled/,
        )
      expect((await refuses(c, AAL2(fin), crypto.randomUUID())).message).toMatch(/unknown order/)
    })
  })

  it('answers the report it belongs to, and refuses a report of another order', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const other = await paidOrder(c)
      const fin = await staff(c, 'finance_admin')
      const open = (x: { cust: string; order: string }) =>
        callJson(
          c,
          AAL2(x.cust),
          `select public.open_support_case($1,'missing_item','The rice was not in the bag',$2) r`,
          [x.order, `report-${x.order}`],
        ) as Promise<{ id: string }>
      const mine = await open(o)
      const theirs = await open(other)
      expect((await refuses(c, AAL2(fin), o.order, { report: theirs.id })).message).toMatch(
        /unknown case/,
      )
      await sendBack(c, fin, o.order, { amount: 50000, report: mine.id, reason: 'Sorry for that' })
      const k = (
        await c.query(
          `select status, decision, decision_reason, decided_by from public.support_cases where id=$1`,
          [mine.id],
        )
      ).rows[0]
      expect(k).toMatchObject({ status: 'decided', decision: 'partial_refund', decided_by: fin })
      expect(k.decision_reason).toMatch(/^Sorry for that/)
      expect(
        (await refuses(c, AAL2(fin), o.order, { amount: 100, report: mine.id })).message,
      ).toMatch(/case_invalid_transition/)
    })
  })
})

describe('when Paystack is unsure, or says two different things', () => {
  it('an unknown answer waits for a person of the money team; the flag goes away with it', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const fin = await staff(c, 'finance_admin')
      const r = await sendBack(c, fin, o.order)
      await paystackSays(c, r.id, 'unknown')
      expect((await refundRow(c, r.id)).status).toBe('reconciliation_required')
      const flags = () =>
        callJson(c, AAL2(fin), `select public.list_reconciliation_flags() r`) as Promise<
          { reason: string; details: { refund?: string } }[]
        >
      expect((await flags()).some((f) => f.details?.refund === r.id)).toBe(true)
      const solve = `select public.refund_reconcile($1,$2,$3,$4) r`
      const support = await staff(c, 'support_agent')
      for (const who of [AAL2(o.cust), AAL2(support), AAL1(fin), null])
        expect(
          (await callFails(c, who, solve, [r.id, 'succeeded', 'RF-9', 'Seen on Paystack'])).code,
        ).toBe(PRIV_DENIED)
      expect(
        (await callFails(c, AAL2(fin), solve, [r.id, 'succeeded', 'RF-9', ''])).message,
      ).toMatch(/reason/)
      expect(
        (await callFails(c, AAL2(fin), solve, [r.id, 'succeeded', null, 'Seen on Paystack']))
          .message,
      ).toMatch(/provider_reference_required/)
      expect(
        await callJson(c, AAL2(fin), solve, [r.id, 'succeeded', 'RF-9', 'Seen on Paystack']),
      ).toMatchObject({ status: 'succeeded' })
      expect(await orderStatusOf(c, o.order)).toBe('REFUNDED')
      expect((await flags()).some((f) => f.details?.refund === r.id)).toBe(false)
      expect(
        (await callFails(c, AAL2(fin), solve, [r.id, 'failed', null, 'Changed my mind'])).message,
      ).toMatch(/refund_invalid_transition/)
    })
  })

  it('a later answer that says the opposite is flagged and changes no money', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const id = await refunded(c, o.order)
      expect(await paystackSays(c, id, 'failed')).toMatchObject({ ok: false, conflict: true })
      expect((await refundRow(c, id)).status).toBe('succeeded')
      expect(await paidOut(c, o.order)).toBe(o.received)
      const flag = await c.query(
        `select 1 from public.reconciliation_flags where reason='refund_outcome_conflict' and details->>'refund'=$1`,
        [id],
      )
      expect(flag.rowCount).toBe(1)
    })
  })

  it('an event of Paystack settles exactly the refund it is about, also when one payment has two', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const fin = await staff(c, 'finance_admin')
      const small = await sendBack(c, fin, o.order, { amount: 20_000 })
      const big = await sendBack(c, fin, o.order, { amount: 30_000 })
      expect(small.reference).toBe(big.reference)
      const find = async (amount: number | null, own: string | null) =>
        (
          await c.query(`select public.refund_find_processing($1,$2,$3) r`, [
            small.reference,
            amount,
            own,
          ])
        ).rows[0].r
      expect(await find(null, big.id.toUpperCase())).toBe(big.id)
      expect(await find(30_000, null)).toBe(big.id)
      expect(await find(20_000, null)).toBe(small.id)
      expect(await find(null, small.id)).toBe(small.id)
      expect(await find(null, '00000000-0000-4000-8000-000000000000')).toBeNull()
      expect(await find(12_345, null)).toBeNull() // sent by hand in Paystack, not from here
      // Paystack did not answer; when it does, nobody has to look any more
      await paystackSays(c, big.id, 'unknown')
      const waiting = async () =>
        (
          await c.query(
            `select count(*)::int n from public.reconciliation_flags where order_id=$1 and resolved_at is null`,
            [o.order],
          )
        ).rows[0].n
      expect(await waiting()).toBe(1)
      await paystackSays(c, big.id, 'succeeded', null) // an event may come without a number of its own
      expect((await refundRow(c, big.id)).provider_refund_ref).toBe(`paystack-refund-${big.id}`)
      // ... and Paystack's answer with its own number a moment later. That is the same good news, not a conflict.
      expect(await paystackSays(c, big.id, 'succeeded', 'paystack-refund-4711')).toMatchObject({
        ok: true,
        replayed: true,
      })
      expect((await refundRow(c, big.id)).provider_refund_ref).toBe('paystack-refund-4711')
      expect(await paystackSays(c, big.id, 'succeeded', `paystack-refund-${big.id}`)).toMatchObject(
        {
          replayed: true,
        },
      )
      expect(await waiting()).toBe(0)
      // another refund at Paystack for the same thing would be money sent twice: a person has to look
      expect(await paystackSays(c, big.id, 'succeeded', 'paystack-refund-4712')).toMatchObject({
        conflict: true,
      })
      expect(await find(null, big.id)).toBeNull()
    })
  })

  it('only the app itself passes on what Paystack says, and one Paystack refund belongs to one refund', async () => {
    await withTx(async (c) => {
      const a = await paidOrder(c)
      const b = await paidOrder(c)
      const fin = await staff(c, 'finance_admin')
      const ra = await sendBack(c, fin, a.order)
      const rb = await sendBack(c, fin, b.order)
      for (const who of [AAL2(fin), AAL2(a.cust), null])
        for (const sql of [
          `select public.refund_provider_outcome($1,'succeeded','RF-same','x')`,
          `select public.refund_set_provider_ref($1,'RF-same')`,
        ])
          expect((await callFails(c, who, sql, [ra.id])).code, sql).toBe(PRIV_DENIED)
      await paystackSays(c, ra.id, 'succeeded', 'RF-same')
      await c.query('savepoint twice')
      await expect(paystackSays(c, rb.id, 'succeeded', 'RF-same')).rejects.toThrow()
      await c.query('rollback to savepoint twice')
      expect((await refundRow(c, rb.id)).status).toBe('processing')
    })
  })
})

describe('the database itself backs the money rules (even when the functions are bypassed)', () => {
  const insert = `insert into public.refunds (order_id, amount_kobo, reason, requested_by, source) values ($1,$2,'direct insert',$3,'staff')`

  it('refunds above the ledger are refused by the trigger, whoever inserts them', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      expect((await failure(c, insert, [o.order, o.received + 1, o.cust])).message).toMatch(
        /refund_exceeds_received/,
      )
      await c.query(insert, [o.order, o.received - 10, o.cust])
      expect((await failure(c, insert, [o.order, 11, o.cust])).message).toMatch(
        /refund_exceeds_received/,
      )
      await c.query(insert, [o.order, 10, o.cust])
    })
  })

  it('jumps, a changed amount or order, and rewriting the record are refused even for the table owner', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const id = (await c.query(`${insert} returning id`, [o.order, 100, o.cust])).rows[0].id
      for (const to of ['made_up', 'succeeded', 'processing', 'failed'])
        expect(
          (await failure(c, `update public.refunds set status=$2 where id=$1`, [id, to])).message,
          to,
        ).toMatch(/refund_invalid_transition|violates check/)
      expect(
        (await failure(c, `update public.refunds set amount_kobo=1 where id=$1`, [id])).message,
      ).toMatch(/refund_core_immutable/)
      expect(
        (
          await failure(c, `update public.refunds set order_id=$2 where id=$1`, [
            id,
            (await paidOrder(c)).order,
          ])
        ).message,
      ).toMatch(/refund_core_immutable/)
      const done = await refunded(c, (await paidOrder(c)).order)
      for (const to of ['requested', 'approved', 'processing', 'failed'])
        expect(
          (await failure(c, `update public.refunds set status=$2 where id=$1`, [done, to])).message,
          to,
        ).toMatch(/refund_invalid_transition/)
      expect(
        (await failure(c, `delete from public.refund_events where refund_id=$1`, [done])).message,
      ).toMatch(/append-only/)
    })
  })
})

describe('who can read refunds', () => {
  it('customers see only their own; shops, riders and strangers none; who did it stays inside the team', async () => {
    await withTx(async (c) => {
      const a = await paidOrder(c)
      const b = await paidOrder(c)
      const fin = await staff(c, 'finance_admin')
      const ra = await sendBack(c, fin, a.order)
      await sendBack(c, fin, b.order)
      const count = (who: Principal, table: string) =>
        as(c, who, async () => (await c.query(`select 1 from public.${table}`)).rowCount)
      expect(await count(AAL2(a.cust), 'refunds')).toBe(1)
      expect(await count(AAL2(b.cust), 'refunds')).toBe(1)
      expect(await count(AAL2(a.owner), 'refunds')).toBe(0)
      const rid = await createUser(c, 'rider')
      await giveRole(c, rid, 'rider')
      expect(await count(rider(rid), 'refunds')).toBe(0)
      expect(await count(AAL2(a.cust), 'refund_events')).toBe(0)
      const sup = await staff(c, 'support_agent')
      expect(await count(AAL2(sup), 'refund_events')).toBeGreaterThanOrEqual(2)
      expect(await count(AAL2(fin), 'refund_events')).toBeGreaterThanOrEqual(2)
      expect(await count(AAL1(fin), 'refunds')).toBe(0)
      const view = await callJson(c, AAL2(a.cust), `select public.my_order_refunds($1) r`, [
        a.order,
      ])
      expect(view.refunds).toHaveLength(1)
      expect(JSON.stringify(view)).not.toMatch(/requested_by|executed_by|decided_by/)
      expect(JSON.stringify(view)).not.toContain(fin)
      expect(
        (await callFails(c, AAL2(b.cust), `select public.my_order_refunds($1)`, [a.order])).code,
      ).toBe(PRIV_DENIED)
      const list = await callJson(c, AAL2(sup), `select public.staff_list_refunds('processing') r`)
      expect(list.some((x: { id: string }) => x.id === ra.id)).toBe(true)
      expect((await callFails(c, AAL2(a.cust), `select public.staff_list_refunds()`)).code).toBe(
        PRIV_DENIED,
      )
    })
  })
})

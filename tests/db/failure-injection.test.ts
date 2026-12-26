import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { AAL2, PNG, as, failure, pool, svc } from './helpers'
import {
  SIGN,
  customerCode,
  isoTx,
  journeyToArrival,
  orderStatus,
  rider,
  riderScans,
  signAtDoor,
} from './rider-helpers'
import { SEND_BACK, paidOrder, sendBackArgs, staff } from './refund-helpers'
import { act, countRows, paidPickup } from './notif-helpers'

afterAll(async () => {
  await pool.end()
})

/** Makes every INSERT into `table` fail, as a stand-in for a database error part-way through a multi-statement function. */
async function failInsertsInto(c: PoolClient, table: string) {
  await c.query(
    `create function app_private.injected_failure() returns trigger language plpgsql as $$ begin raise exception 'injected failure'; end $$`,
  )
  await c.query(
    `create trigger injected_failure before insert on public.${table} for each row execute function app_private.injected_failure()`,
  )
}
const snapshot = async (c: PoolClient, order: string) => ({
  status: await orderStatus(c, order),
  ledger: await countRows(c, `select count(*) n from public.ledger_entries where order_id=$1`, [
    order,
  ]),
  evidence: await countRows(
    c,
    `select count(*) n from public.handover_evidence where order_id=$1`,
    [order],
  ),
  history: await countRows(
    c,
    `select count(*) n from public.order_status_history where order_id=$1`,
    [order],
  ),
  sessionsUsed: await countRows(
    c,
    `select count(*) n from public.delivery_proof_sessions where order_id=$1 and used_at is not null`,
    [order],
  ),
  codesUsed: await countRows(
    c,
    `select count(*) n from public.delivery_qr_codes where order_id=$1 and used_at is not null`,
    [order],
  ),
  notes: await countRows(
    c,
    `select count(*) n from public.notifications n join public.orders o on o.customer_id = n.user_id where o.id=$1`,
    [order],
  ),
})

describe('failure injection: a database error part-way through leaves no partial state', () => {
  it('the end of a delivery: a failure when the evidence row is written rolls back the status step, the code, the session and the notices', async () => {
    await isoTx(async (c) => {
      const x = await journeyToArrival(c)
      const { token } = await customerCode(c, x.cust, x.order)
      const before = await snapshot(c, x.order)
      expect(before).toMatchObject({ status: 'ARRIVAL_DETECTED', evidence: 0, codesUsed: 0 })

      await failInsertsInto(c, 'handover_evidence')
      const signed = await svc(c, () =>
        failure(c, SIGN, [x.r.id, x.order, 'Ada Test', PNG(), PNG()]),
      )
      const scanned = await as(c, rider(x.r.id), () =>
        failure(c, `select public.rider_qr_scan($1,$2)`, [x.order, token]),
      )
      for (const e of [signed, scanned]) expect(e.message).toMatch(/injected failure/)
      expect(await snapshot(c, x.order)).toEqual(before) // nothing half-done

      // and once the fault is gone the same code still completes: the failed attempts consumed nothing
      await c.query(`drop trigger injected_failure on public.handover_evidence`)
      expect(await riderScans(c, x.r.id, x.order, token)).toEqual({ ok: true })
      expect(await signAtDoor(c, x.r.id, x.order)).toMatchObject({ reason: 'already_completed' })
    })
  })

  it('staff_refund: a failure when the first event is recorded leaves no refund, no event and no record', async () => {
    await isoTx(async (c) => {
      const o = await paidOrder(c)
      const fin = await staff(c, 'finance_admin')
      const count = (sql: string) => countRows(c, sql, [o.order])
      const before = {
        refunds: await count(`select count(*) n from public.refunds where order_id=$1`),
        events: await count(
          `select count(*) n from public.refund_events e join public.refunds r on r.id=e.refund_id where r.order_id=$1`,
        ),
        audit: await countRows(c, `select count(*) n from public.audit_events`),
      }
      await failInsertsInto(c, 'refund_events')
      const e = await as(c, AAL2(fin), () => failure(c, SEND_BACK, sendBackArgs(o.order)))
      expect(e.message).toMatch(/injected failure/)
      expect(await count(`select count(*) n from public.refunds where order_id=$1`)).toBe(
        before.refunds,
      )
      expect(
        await count(
          `select count(*) n from public.refund_events e join public.refunds r on r.id=e.refund_id where r.order_id=$1`,
        ),
      ).toBe(before.events)
      expect(await countRows(c, `select count(*) n from public.audit_events`)).toBe(before.audit)
    })
  })

  it('a failing audit write DOES block a privileged change: nothing important is ever changed silently', async () => {
    await isoTx(async (c) => {
      const admin = await staff(c, 'platform_admin')
      const read = async () =>
        (await c.query(`select value from public.platform_settings where key='delivery_base_kobo'`))
          .rows[0]?.value
      const before = await read()
      await failInsertsInto(c, 'audit_events')
      const e = await as(c, AAL2(admin), () =>
        failure(
          c,
          `select public.set_platform_setting('delivery_base_kobo', '77700'::jsonb, 'Fixture reason for this test')`,
        ),
      )
      expect(e.message).toMatch(/injected failure/)
      expect(await read()).toEqual(before)
    })
  })

  it('notifications exist only for committed events: a rolled-back business step leaves no notice', async () => {
    await isoTx(async (c) => {
      const o = await paidPickup(c)
      const notes = () =>
        countRows(
          c,
          `select count(*) n from public.notifications where user_id = any($1::uuid[])`,
          [[o.cust, o.owner]],
        )
      const before = await notes()
      await c.query('savepoint before_step')
      await act(c, o.owner, o.order, 'accept')
      expect(await notes()).toBeGreaterThan(before) // the event produced a notice inside its own transaction
      await c.query('rollback to savepoint before_step')
      expect(await notes()).toBe(before) // ...and the rollback took it away
      expect(await orderStatus(c, o.order)).toBe('PAID')
    })
  })
})

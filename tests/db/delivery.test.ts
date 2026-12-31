import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  AAL1,
  AAL2,
  PNG,
  PRIV_DENIED,
  as,
  createUser,
  failure,
  giveRole,
  mkVendor,
  pool,
  svc,
} from './helpers'
import {
  SIGN,
  accept,
  callFails,
  callJson,
  collect,
  customerCode,
  customerScans,
  deliveryOrder,
  isoTx,
  journeyToArrival,
  mkRider,
  mkShop,
  orderStatus,
  pickupAtHandover,
  postFix,
  rider,
  riderCode,
  riderScans,
  signAtDoor,
} from './rider-helpers'

afterAll(async () => {
  await pool.end()
})

const hist = async (c: PoolClient, order: string) =>
  (
    await c.query(
      `select to_status from public.order_status_history where order_id=$1 order by id`,
      [order],
    )
  ).rows.map((r) => r.to_status as string)
const evidenceCount = async (c: PoolClient, order: string) =>
  Number(
    (
      await c.query(`select count(*)::int n from public.handover_evidence where order_id=$1`, [
        order,
      ])
    ).rows[0].n,
  )
const audit = async (c: PoolClient, action: string, order: string) =>
  Number(
    (
      await c.query(
        `select count(*)::int n from public.audit_events where action=$1 and entity_id=$2`,
        [action, order],
      )
    ).rows[0].n,
  )

type AtDoor = Awaited<ReturnType<typeof journeyToArrival>>
/** Every way that ends a delivery, from the rider standing at the door. */
const WAYS = [
  {
    way: 'the customer signs on the rider’s phone',
    finish: (c: PoolClient, x: AtDoor) => signAtDoor(c, x.r.id, x.order),
    method: 'drawn',
    channel: 'rider_phone',
    by: (x: AtDoor) => x.r.id,
  },
  {
    way: 'the rider scans the customer’s code',
    finish: async (c: PoolClient, x: AtDoor) =>
      riderScans(c, x.r.id, x.order, (await customerCode(c, x.cust, x.order)).token),
    method: 'qr',
    channel: 'qr',
    by: (x: AtDoor) => x.r.id,
  },
  {
    way: 'the customer scans the rider’s code',
    finish: async (c: PoolClient, x: AtDoor) =>
      customerScans(c, x.cust, x.order, (await riderCode(c, x.r.id, x.order)).token),
    method: 'qr',
    channel: 'qr',
    by: (x: AtDoor) => x.cust,
  },
]
/** The two codes at the door: who opens one, who scans it. */
const CODES = [
  {
    code: 'the customer’s code',
    open: (c: PoolClient, x: AtDoor) => customerCode(c, x.cust, x.order),
    scan: (c: PoolClient, x: AtDoor, token: string) => riderScans(c, x.r.id, x.order, token),
    note: 'delivery_qr.wrong_scan',
  },
  {
    code: 'the rider’s code',
    open: (c: PoolClient, x: AtDoor) => riderCode(c, x.r.id, x.order),
    scan: (c: PoolClient, x: AtDoor, token: string) => customerScans(c, x.cust, x.order, token),
    note: 'delivery_qr.wrong_token',
  },
]

describe('delivery completion is server-authoritative', () => {
  it.each(WAYS)(
    'arrival alone never completes; then $way, and all of it is written at once and only once',
    async ({ finish, method, channel, by }) => {
      await isoTx(async (c) => {
        const x = await journeyToArrival(c)
        expect(await orderStatus(c, x.order)).toBe('ARRIVAL_DETECTED')
        expect(await evidenceCount(c, x.order)).toBe(0)

        expect(await finish(c, x)).toEqual({ ok: true })
        expect(await orderStatus(c, x.order)).toBe('COMPLETED')
        expect((await hist(c, x.order)).slice(-5)).toEqual([
          'EN_ROUTE',
          'ARRIVAL_DETECTED',
          'AWAITING_RECIPIENT_PROOF',
          'DELIVERED',
          'COMPLETED',
        ])
        const ev = (
          await c.query(
            `select evidence_kind, capture_method, confirmation_channel, assignment_id, proof_session_id, arrival_detected_at,
                    completed_by, octet_length(signature_png) n, octet_length(rider_signature_png) rn
               from public.handover_evidence where order_id=$1`,
            [x.order],
          )
        ).rows[0]
        expect(ev).toMatchObject({
          evidence_kind: 'delivery',
          capture_method: method,
          confirmation_channel: channel,
          assignment_id: x.a.assignment_id,
          completed_by: by(x),
        })
        expect(ev.arrival_detected_at).not.toBeNull()
        expect(ev.proof_session_id).not.toBeNull()
        if (method === 'drawn') expect(Math.min(ev.n, ev.rn)).toBeGreaterThan(300)
        else expect([ev.n, ev.rn]).toEqual([null, null])
        const a = (
          await c.query(
            `select status, completed_at from public.delivery_assignments where id=$1`,
            [x.a.assignment_id],
          )
        ).rows[0]
        expect(a.status).toBe('completed')
        expect(a.completed_at).not.toBeNull()
        expect(await audit(c, 'delivery.completed', x.order)).toBe(1)

        // whoever comes again, whichever way, hears that it is done, and nothing more is written
        expect(await signAtDoor(c, x.r.id, x.order)).toEqual({
          ok: false,
          reason: 'already_completed',
        })
        expect(await riderScans(c, x.r.id, x.order, 'ANYTHING')).toEqual({
          ok: false,
          reason: 'already_completed',
        })
        expect(await customerScans(c, x.cust, x.order, 'ANYTHING')).toEqual({
          ok: false,
          reason: 'already_completed',
        })
        expect(await evidenceCount(c, x.order)).toBe(1)
        expect(await audit(c, 'delivery.completed', x.order)).toBe(1)
        expect((await hist(c, x.order)).filter((s) => s === 'COMPLETED')).toHaveLength(1)
      })
    },
  )

  it('completion frees the rider slot, stops location storage, and the rider can take new work', async () => {
    await isoTx(async (c) => {
      const x = await journeyToArrival(c)
      const loc = async () =>
        Number(
          (
            await c.query(
              `select count(*)::int n from public.rider_location_current where rider_id=$1`,
              [x.r.id],
            )
          ).rows[0].n,
        )
      expect(await loc()).toBe(1)
      await signAtDoor(c, x.r.id, x.order)
      expect(await loc()).toBe(0) // no work left -> no stored position
      // posting is refused now: there is no active work
      expect(
        (await callFails(c, rider(x.r.id), `select public.rider_post_location(0.01,0.01,10,now())`))
          .message,
      ).toMatch(/tracking_not_active/)
      // the slot is free: five more deliveries fit, the sixth does not
      const shop = await mkShop(c)
      const orders: string[] = []
      for (let i = 0; i < 6; i++) orders.push((await deliveryOrder(c, { shop })).order)
      for (let i = 0; i < 5; i++) await accept(c, x.r.id, orders[i]!)
      expect(
        (await callFails(c, rider(x.r.id), `select public.rider_accept_order($1)`, [orders[5]]))
          .message,
      ).toMatch(/capacity_reached/)
      // tracking for the finished order is closed
      const tr = await callJson(c, AAL2(x.cust), `select public.get_order_tracking($1) r`, [
        x.order,
      ])
      expect(tr.tracking).toBe(false)
      expect(tr.reason).toBe('not_in_transit')
    })
  })
})

describe.each(CODES)('$code at the door', ({ open, scan, note }) => {
  const expectWaiting = async (c: PoolClient, order: string) => {
    expect(await orderStatus(c, order)).toBe('ARRIVAL_DETECTED')
    expect(await evidenceCount(c, order)).toBe(0)
  }

  it('is long, kept only as a fingerprint, lasts ten minutes, and opening it completes nothing', async () => {
    await isoTx(async (c) => {
      const x = await journeyToArrival(c)
      const { token } = await open(c, x)
      expect(token).toMatch(/^[0-9A-F]{20}$/)
      const { rows } = await c.query(
        `select token_hash, extract(epoch from expires_at - now())::int as left_s from public.delivery_qr_codes where order_id=$1`,
        [x.order],
      )
      expect(rows).toHaveLength(1)
      expect(rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/)
      expect(rows[0].token_hash).not.toContain(token.toLowerCase())
      expect(rows[0].left_s).toBe(600)
      await expectWaiting(c, x.order)
      // small letters are the same code
      expect(await scan(c, x, token.toLowerCase())).toEqual({ ok: true })
    })
  })

  it('opened again: the new one counts, the old one is dead', async () => {
    await isoTx(async (c) => {
      const x = await journeyToArrival(c)
      const first = await open(c, x)
      const second = await open(c, x)
      expect(second.token).not.toBe(first.token)
      const live = await c.query(
        `select 1 from public.delivery_qr_codes where order_id=$1 and used_at is null and invalidated_at is null`,
        [x.order],
      )
      expect(live.rowCount).toBe(1)
      expect(await scan(c, x, first.token)).toEqual({ ok: false, reason: 'wrong_qr' })
      await expectWaiting(c, x.order)
      expect(await scan(c, x, second.token)).toEqual({ ok: true })
    })
  })

  it('five wrong codes lock it, also for the right one, and each is on the record', async () => {
    await isoTx(async (c) => {
      const x = await journeyToArrival(c)
      const { token } = await open(c, x)
      for (let i = 0; i < 5; i++)
        expect(await scan(c, x, `WRONG${i}`)).toEqual({ ok: false, reason: 'wrong_qr' })
      expect(await scan(c, x, token)).toEqual({ ok: false, reason: 'qr_locked' })
      await expectWaiting(c, x.order)
      expect(await audit(c, note, x.order)).toBe(5)
      // a new code is the way on
      expect(await scan(c, x, (await open(c, x)).token)).toEqual({ ok: true })
    })
  })

  it('too old: refused', async () => {
    await isoTx(async (c) => {
      const x = await journeyToArrival(c)
      const { token } = await open(c, x)
      await c.query(
        `update public.delivery_qr_codes set expires_at = now() - interval '1 second' where order_id=$1`,
        [x.order],
      )
      expect(await scan(c, x, token)).toEqual({ ok: false, reason: 'qr_expired' })
      await expectWaiting(c, x.order)
    })
  })

  it('belongs to one order and one trip: no other order, no other rider can use it', async () => {
    await isoTx(async (c) => {
      const shop = await mkShop(c)
      const a = await journeyToArrival(c, { shop })
      const b = await journeyToArrival(c, { shop })
      const [codeA, codeB] = [await open(c, a), await open(c, b)]
      expect(await scan(c, b, codeA.token)).toEqual({ ok: false, reason: 'wrong_qr' })
      expect(await scan(c, b, codeB.token)).toEqual({ ok: true })
      await expectWaiting(c, a.order)

      // the first trip ends and a second rider stands at the door: the code of the first trip is worth nothing
      await c.query(
        `update public.delivery_assignments set status='released', released_at=now(), release_reason='test' where id=$1`,
        [a.a.assignment_id],
      )
      const r2 = await mkRider(c)
      const { rows } = await c.query(
        `insert into public.delivery_assignments (order_id, rider_id, shift_id, slot, assignment_no, status, arrival_detected_at)
         values ($1,$2,$3,1,2,'en_route',now()) returning id`,
        [a.order, r2.id, r2.shift],
      )
      const now = { ...a, r: r2, a: { ...a.a, assignment_id: rows[0].id as string } }
      expect(await scan(c, now, codeA.token)).toEqual({ ok: false, reason: 'qr_unavailable' })
      await expectWaiting(c, a.order)
      expect(await scan(c, now, (await open(c, now)).token)).toEqual({ ok: true })
      const ev = await c.query(
        `select assignment_id from public.handover_evidence where order_id=$1`,
        [a.order],
      )
      expect(ev.rows[0].assignment_id).toBe(rows[0].id)
    })
  })

  it('cannot be scanned by the one who opened it', async () => {
    await isoTx(async (c) => {
      const x = await journeyToArrival(c)
      const { token } = await open(c, x)
      const other = CODES.find((k) => k.note !== note)!
      expect(await other.scan(c, x, token)).toEqual({ ok: false, reason: 'qr_unavailable' })
      await expectWaiting(c, x.order)
    })
  })
})

describe('what is refused (and the order stays put)', () => {
  const expectUnchanged = async (c: PoolClient, order: string) => {
    expect(await orderStatus(c, order)).toBe('ARRIVAL_DETECTED')
    expect(await evidenceCount(c, order)).toBe(0)
  }
  /** Asks with the server's key, the way the app does after it compared the signature. */
  const sign = (c: PoolClient, params: unknown[]) => svc(c, () => failure(c, SIGN, params))

  it('missing, tiny, huge and non-PNG signatures are refused, of the customer and of the rider', async () => {
    await isoTx(async (c) => {
      const x = await journeyToArrival(c)
      for (const bad of [null, Buffer.alloc(10, 1), Buffer.alloc(600, 1), PNG(20), PNG(401_000)]) {
        expect(
          (await sign(c, [x.r.id, x.order, 'Ada Obi', bad, PNG()])).message,
          'customer',
        ).toMatch(/signature_required/)
        expect((await sign(c, [x.r.id, x.order, 'Ada Obi', PNG(), bad])).message, 'rider').toMatch(
          /signature_required/,
        )
      }
      await expectUnchanged(c, x.order)
      expect(await signAtDoor(c, x.r.id, x.order)).toEqual({ ok: true })
    })
  })

  it('invalid recipient names are refused', async () => {
    await isoTx(async (c) => {
      const x = await journeyToArrival(c)
      for (const name of [null, '', 'A', ' '.repeat(5), 'x'.repeat(81)])
        expect((await sign(c, [x.r.id, x.order, name, PNG(), PNG()])).message).toMatch(
          /recipient_required/,
        )
      await expectUnchanged(c, x.order)
    })
  })

  it('while the parcel is still travelling nobody can finish: no signature, no code', async () => {
    await isoTx(async (c) => {
      const y = await deliveryOrder(c)
      const r = await mkRider(c)
      const a = await accept(c, r.id, y.order)
      const refused = async (stage: string) => {
        const said = [
          await sign(c, [r.id, y.order, 'Ada Obi', PNG(), PNG()]),
          await callFails(c, AAL2(y.cust), `select public.customer_qr_open($1)`, [y.order]),
          await callFails(c, rider(r.id), `select public.rider_qr_open($1)`, [y.order]),
          await callFails(c, rider(r.id), `select public.rider_qr_scan($1,'ABCDEF1234')`, [
            y.order,
          ]),
          await callFails(c, AAL2(y.cust), `select public.customer_qr_confirm($1,'ABCDEF1234')`, [
            y.order,
          ]),
        ]
        for (const e of said) expect(e.message, stage).toMatch(/invalid_transition/)
      }
      await refused('taken')
      await collect(c, y.owner, r.id, y.order)
      await refused('collected')
      await callJson(c, rider(r.id), `select public.rider_start_route($1) r`, [a.assignment_id])
      await refused('on the road')
      // far-away fixes never detect arrival
      await postFix(c, r.id, { lat: 0, lng: 0 })
      await refused('far away')
      expect(await evidenceCount(c, y.order)).toBe(0)
    })
  })

  it.each(WAYS)('a failure part-way leaves no partial state: $way', async ({ finish }) => {
    await isoTx(async (c) => {
      const x = await journeyToArrival(c)
      await c.query(
        `create function pg_temp.boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$`,
      )
      await c.query(
        `create trigger boom before update on public.delivery_assignments for each row
             when (new.status = 'completed') execute function pg_temp.boom()`,
      )
      await c.query('savepoint before')
      await expect(finish(c, x)).rejects.toThrow(/boom/)
      await c.query('rollback to savepoint before')
      await c.query(`alter table public.delivery_assignments disable trigger boom`)
      await expectUnchanged(c, x.order)
      const { rows } = await c.query(
        `select a.status, (select count(*)::int from public.delivery_qr_codes q where q.order_id=a.order_id and q.used_at is not null) used
             from public.delivery_assignments a where a.id=$1`,
        [x.a.assignment_id],
      )
      expect(rows[0]).toEqual({ status: 'en_route', used: 0 })
      // after the fault is gone the same request succeeds
      expect(await finish(c, x)).toEqual({ ok: true })
    })
  })
})

describe('who may and may not complete a delivery', () => {
  it('nobody signed in can use the signature way past the app; with the server key it must be the rider of this order', async () => {
    await isoTx(async (c) => {
      const x = await journeyToArrival(c)
      const other = await mkRider(c)
      const admin = await createUser(c, 'admin')
      await giveRole(c, admin, 'platform_admin')
      for (const [label, who] of [
        ['rider', rider(x.r.id)],
        ['customer', AAL2(x.cust)],
        ['shop owner', AAL2(x.owner)],
        ['admin', AAL2(admin)],
        ['anonymous', null],
      ] as const) {
        const e = await as(c, who, () =>
          failure(c, SIGN, [x.r.id, x.order, 'Ada Obi', PNG(), PNG()]),
        )
        expect(e.code, label).toBe(PRIV_DENIED)
      }
      for (const [label, actor, code] of [
        ['another rider', other.id, PRIV_DENIED],
        ['the customer', x.cust, PRIV_DENIED],
        ['the shop', x.owner, PRIV_DENIED],
        ['nobody', null, '28000'],
      ] as const) {
        const e = await svc(c, () => failure(c, SIGN, [actor, x.order, 'Ada Obi', PNG(), PNG()]))
        expect(e.code, label).toBe(code)
      }
      expect(await orderStatus(c, x.order)).toBe('ARRIVAL_DETECTED')
      expect(await evidenceCount(c, x.order)).toBe(0)
    })
  })

  it('codes are opened and scanned by the customer and the rider of this order, and by nobody else', async () => {
    await isoTx(async (c) => {
      const x = await journeyToArrival(c)
      const stranger = await createUser(c, 'stranger')
      const other = await mkRider(c)
      const staff = await createUser(c, 'staff')
      await giveRole(c, staff, 'support_agent')
      const mine = await customerCode(c, x.cust, x.order)
      const callers: [string, ReturnType<typeof AAL2> | null][] = [
        ['shop owner', AAL2(x.owner)],
        ['stranger', AAL2(stranger)],
        ['another rider', rider(other.id)],
        ['support', AAL2(staff)],
        ['anonymous', null],
      ]
      const tries = (who: ReturnType<typeof AAL2> | null, label: string, functions: string[]) =>
        as(c, who, async () => {
          for (const f of functions) {
            const e = await failure(
              c,
              `select public.${f}`,
              f.includes('$2') ? [x.order, mine.token] : [x.order],
            )
            expect(['42501', '28000'], `${f} as ${label}`).toContain(e.code)
          }
        })
      const [CO, RO, RS, CS] = [
        'customer_qr_open($1)',
        'rider_qr_open($1)',
        'rider_qr_scan($1,$2)',
        'customer_qr_confirm($1,$2)',
      ] as [string, string, string, string]
      for (const [label, who] of callers) await tries(who, label, [CO, RO, RS, CS])
      await tries(rider(x.r.id), 'the rider', [CO, CS])
      await tries(AAL2(x.cust), 'the customer', [RO, RS])
      // an account with an authenticator has to show it first
      await tries(AAL1(x.cust), 'customer at aal1', [CO, CS])
      await tries(AAL1(x.r.id), 'rider at aal1', [RO, RS])
      expect(await orderStatus(c, x.order)).toBe('ARRIVAL_DETECTED')
      expect(await evidenceCount(c, x.order)).toBe(0)
      expect(await riderScans(c, x.r.id, x.order, mine.token)).toEqual({ ok: true })
    })
  })

  it('a rider who is also the customer of the order cannot confirm their own delivery, whichever way', async () => {
    await isoTx(async (c) => {
      const r = await mkRider(c)
      const x = await journeyToArrival(c, { rider: r })
      await c.query(`update public.orders set customer_id=$1 where id=$2`, [r.id, x.order])
      const refused = (e: { code?: string }) => expect(e.code).toBe(PRIV_DENIED)
      refused(await svc(c, () => failure(c, SIGN, [r.id, x.order, 'Ada Obi', PNG(), PNG()])))
      const own = await customerCode(c, r.id, x.order)
      refused(
        await callFails(c, rider(r.id), `select public.rider_qr_scan($1,$2)`, [x.order, own.token]),
      )
      const shown = await riderCode(c, r.id, x.order)
      refused(
        await callFails(c, AAL2(r.id), `select public.customer_qr_confirm($1,$2)`, [
          x.order,
          shown.token,
        ]),
      )
      expect(await orderStatus(c, x.order)).toBe('ARRIVAL_DETECTED')
    })
  })

  it('no API role can write orders, evidence, assignments or codes directly; evidence is append-only', async () => {
    await isoTx(async (c) => {
      const x = await journeyToArrival(c)
      await signAtDoor(c, x.r.id, x.order)
      for (const [label, who] of [
        ['rider', rider(x.r.id)],
        ['customer', AAL2(x.cust)],
        ['shop', AAL2(x.owner)],
      ] as const) {
        for (const sql of [
          `update public.orders set status='REFUNDED' where id='${x.order}'`,
          `update public.delivery_assignments set status='completed' where id='${x.a.assignment_id}'`,
          `delete from public.handover_evidence where order_id='${x.order}'`,
          `update public.handover_evidence set recipient_name='Eve' where order_id='${x.order}'`,
          `insert into public.handover_evidence (order_id, recipient_name, signature_png, signature_sha256, completed_by) select '${x.order}','Eve','\\x00','x','${x.cust}'`,
          `select * from public.delivery_proof_sessions`,
          `select * from public.delivery_qr_codes`,
        ]) {
          const e = await as(c, who, () => failure(c, sql))
          expect(e.code, `${label}: ${sql}`).toBe(PRIV_DENIED)
        }
      }
      // even the owner of the database role cannot edit it (append-only trigger)
      expect(
        (await failure(c, `update public.handover_evidence set recipient_name='Eve'`)).message,
      ).toMatch(/append-only/)
      expect((await failure(c, `delete from public.handover_evidence`)).message).toMatch(
        /append-only/,
      )
    })
  })

  it('delivery evidence is visible to the customer only; the shop and the rider cannot read it; staff use the audited function', async () => {
    await isoTx(async (c) => {
      const x = await journeyToArrival(c)
      await signAtDoor(c, x.r.id, x.order)
      const count = (who: ReturnType<typeof AAL2>) =>
        as(c, who, async () => (await c.query(`select 1 from public.handover_evidence`)).rowCount)
      expect(await count(AAL2(x.cust))).toBe(1)
      expect(await count(AAL2(x.owner))).toBe(0)
      expect(await count(rider(x.r.id))).toBe(0)
      const staff = await createUser(c, 'staff')
      await giveRole(c, staff, 'support_agent')
      const fin = await createUser(c, 'fin')
      await giveRole(c, fin, 'finance_admin')
      expect(await count(AAL2(staff))).toBe(0) // no broad table read for staff either
      // audited access
      expect(
        (
          await callFails(c, AAL2(staff), `select public.staff_get_delivery_proof($1,'short')`, [
            x.order,
          ])
        ).message,
      ).toMatch(/purpose_required/)
      const meta = await callJson(
        c,
        AAL2(staff),
        `select public.staff_get_delivery_proof($1,'dispute DS-1 review of delivery') r`,
        [x.order],
      )
      expect(meta).toMatchObject({ found: true, kind: 'delivery', method: 'drawn' })
      expect(meta.signature_png_base64).toBeNull()
      const full = await callJson(
        c,
        AAL2(staff),
        `select public.staff_get_delivery_proof($1,'dispute DS-1 review of delivery',true) r`,
        [x.order],
      )
      expect(typeof full.signature_png_base64).toBe('string')
      expect(await audit(c, 'delivery_proof.viewed_by_staff', x.order)).toBe(2)
      // finance, the rider and the shop have no such function
      for (const who of [AAL2(fin), rider(x.r.id), AAL2(x.owner), AAL1(staff)]) {
        const e = await callFails(
          c,
          who,
          `select public.staff_get_delivery_proof($1,'a long enough purpose')`,
          [x.order],
        )
        expect(e.code).toBe(PRIV_DENIED)
      }
    })
  })

  it('only the reviewed functions can reach the proof or completed states', async () => {
    const defs = await pool.query(
      `select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname = 'public' and p.prosrc ~ '''(DELIVERED|COMPLETED|AWAITING_RECIPIENT_PROOF)'''
        order by 1`,
    )
    // any new function that names these states must be added here deliberately, after review
    expect(defs.rows.map((r) => r.proname as string)).toEqual([
      'admin_order', // read-only: one order for the staff page
      'admin_overview', // read-only counts
      'admin_today', // read-only: what is on the way, what is stuck
      'admin_user_detail', // read-only: what this person bought
      'buy_again', // read-only: items of finished orders
      'case_close',
      'complete_pickup',
      'complete_pickup_qr', // the shop scans or types the customer's pickup code: no signature
      'create_orders', // counts unpaid orders for pay at the door
      'create_review',
      'customer_pickup_qr_confirm', // the customer scans the shop's QR code
      'customer_qr_confirm', // the customer scans the rider's QR code (signed in, aal2, must be the customer)
      'customer_qr_open', // the customer opens their own code for the rider to scan; completes nothing
      'customer_request_return',
      'delivery_contacts', // read-only: phone numbers while the parcel is on its way
      'get_shop', // read-only: how many orders a shop has finished
      'my_order_review',
      'open_support_case',
      'ops_handle_delivery_exception',
      'order_destination', // read-only: who may still see the address
      'purge_location_data', // the clean-up: only reads which orders are over, to drop old photos
      'rider_delivery_complete', // service role only: the app compares the customer's signature first (see riders.test.ts)
      'rider_qr_open', // opens a ten-minute code for an ARRIVED delivery; completes nothing
      'rider_qr_scan', // the assigned rider scans the customer's code and the delivery is confirmed
      'shop_orders', // read-only: the shop's own list
      'staff_decide_return',
      'staff_finish_order', // staff, with a reason, on the record: the parcel arrived but nobody could sign
      'vendor_settlement_summary', // read-only sums
    ])
  })
})

describe('vendor counter handover by code', () => {
  it('a shop member resolves exactly one pending pickup from its code; strangers, customers and other shops cannot; nothing is completed', async () => {
    await isoTx(async (c) => {
      const o = await pickupAtHandover(c)
      const code = o.code
      const find = (who: ReturnType<typeof AAL2>, v: string) =>
        callJson(c, who, `select public.vendor_find_pickup_by_code($1) r`, [v])
      const ok = await find(AAL2(o.owner), code.toLowerCase())
      expect(ok).toMatchObject({ found: true, order_id: o.order })
      expect(ok.items.length).toBeGreaterThan(0)
      expect(await orderStatus(c, o.order)).toBe('PICKUP_AWAITING_HANDOVER') // looking up never completes
      // another shop sees nothing, and a customer who is not shop staff cannot call it
      const other = await createUser(c, 'other')
      await mkVendor(c, { owner: other })
      expect(await find(AAL2(other), code)).toMatchObject({ found: false })
      expect(
        (await callFails(c, AAL2(o.cust), `select public.vendor_find_pickup_by_code($1)`, [code]))
          .code,
      ).toBe(PRIV_DENIED)
      expect(
        (await callFails(c, AAL1(o.owner), `select public.vendor_find_pickup_by_code($1)`, [code]))
          .code,
      ).toBe(PRIV_DENIED)
      // failed look-ups are rate limited per shop member (the order's own failure counter is untouched)
      for (let i = 0; i < 10; i++)
        expect(await find(AAL2(o.owner), `BAD${i}`.padEnd(8, '0'))).toMatchObject({ found: false })
      expect(await find(AAL2(o.owner), code)).toMatchObject({
        found: false,
        reason: 'too_many_attempts',
      })
      const left = (
        await c.query(`select failed_attempts from public.pickup_codes where order_id=$1`, [
          o.order,
        ])
      ).rows[0].failed_attempts
      expect(left).toBe(0)
    })
  })
})

describe('the customer’s number and a rider', () => {
  it('is given to a rider only once the job is accepted', async () => {
    await isoTx(async (c) => {
      const r = await mkRider(c)
      const { order } = await deliveryOrder(c)
      await c.query(
        `update public.order_destinations set receiver_phone_cipher = 'sealed' where order_id = $1`,
        [order],
      )
      const see = (fn: string) => callJson(c, rider(r.id), `select public.${fn}($1) r`, [order])
      expect(await see('order_destination')).toBeNull()
      expect(await see('delivery_contacts')).toBeNull()
      const offers = await callJson(c, rider(r.id), `select public.list_delivery_offers() r`, [])
      expect(JSON.stringify(offers)).not.toMatch(/phone/)
      await accept(c, r.id, order)
      expect((await see('order_destination'))?.receiver_phone_cipher).toBeTruthy()
    })
  })
})

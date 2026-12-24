import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  AAL1,
  AAL2,
  PRIV_DENIED,
  addToCart,
  as,
  claimsOf,
  createUser,
  failure,
  pool,
  setSetting,
  svc,
  withTx,
  type Principal,
} from './helpers'
import { callFails, callJson, mkRider } from './rider-helpers'
import { SEND_BACK, paidOrder, sendBack, sendBackArgs, staff } from './refund-helpers'
import { notesOf } from './notif-helpers'

afterAll(async () => {
  await pool.end()
})

/** The guard: what it writes down, what it holds back, and that only the owner can undo it. */

const PAY_SHOP = `select public.admin_pay_shop($1,$2,null) r`
const num = async (c: PoolClient, sql: string, params: unknown[] = []) =>
  Number((await c.query(sql, params)).rows[0].n)
const balance = (c: PoolClient, vendor: string) =>
  num(c, `select app_private.shop_balance($1) n`, [vendor])
const told = async (c: PoolClient, user: string) =>
  (await notesOf(c, user)).filter((n) => n.kind === 'safety')
const incident = async (c: PoolClient, kind: string, subject: string) =>
  (
    await c.query(
      `select id, level, times, status, title, story, did, link from app_private.guard_incidents where kind=$1 and subject=$2 order by id desc limit 1`,
      [kind, subject],
    )
  ).rows[0] as
    | {
        id: string
        level: string
        times: number
        status: string
        title: string
        story: string
        did: string | null
        link: string | null
      }
    | undefined
const report = (
  c: PoolClient,
  level: string,
  o: { kind?: string; subject?: string; story?: string; quiet?: string } = {},
) =>
  c.query(`select app_private.guard_report($1,$2,$3,'A test title',$4,null,null,$5::interval) r`, [
    o.kind ?? 'test_kind',
    level,
    o.subject ?? 'someone',
    o.story ?? 'Something happened.',
    o.quiet ?? null,
  ])
const only = async (c: PoolClient, who: Principal[], sql: string, params: unknown[] = []) => {
  for (const p of who)
    expect((await callFails(c, p, sql, params)).code, `${sql} ${JSON.stringify(p)}`).toBe(
      PRIV_DENIED,
    )
}
/** A paid and finished order: the shop has 2,865 naira to its name (3,000 less 4.5%). */
async function shopWithMoney(c: PoolClient) {
  const x = await paidOrder(c, { status: 'PICKUP_AWAITING_HANDOVER' })
  await c.query(
    `select app_private.step_order($1, 'PICKUP_AWAITING_HANDOVER', 'COMPLETED', null, 'test_completed')`,
    [x.order],
  )
  const [boss, finance] = [await staff(c, 'platform_admin'), await staff(c, 'finance_admin')]
  await c.query(`delete from app_private.rate_limits where key like 'guard:told:%'`)
  return { ...x, boss, finance }
}
const reference = async (c: PoolClient, order: string) =>
  (
    await c.query(`select reference from public.payment_transactions where order_id=$1 limit 1`, [
      order,
    ])
  ).rows[0].reference as string

describe('what it writes down', () => {
  it('one line for one thing; the owner hears about it once, and again only when it gets worse', async () => {
    await withTx(async (c) => {
      const boss = await staff(c, 'platform_admin')
      await c.query(`delete from app_private.rate_limits where key like 'guard:told:%'`)
      await report(c, 'note')
      const news = async () =>
        (await told(c, boss)).filter((n) => n.title === 'A test title').length
      expect(await news()).toBe(0) // a note is only on the page
      await report(c, 'warning')
      await report(c, 'warning')
      expect(await news()).toBe(1)
      await report(c, 'danger')
      await report(c, 'note')
      expect(await news()).toBe(2)
      expect(await incident(c, 'test_kind', 'someone')).toMatchObject({
        level: 'danger',
        times: 5,
        status: 'open',
      })
    })
  })

  it('a lot of noise does not hide a danger', async () => {
    await withTx(async (c) => {
      const boss = await staff(c, 'platform_admin')
      await c.query(`delete from app_private.rate_limits where key like 'guard:told:%'`)
      for (let i = 0; i < 30; i++) await report(c, 'warning', { subject: `noise ${i}` })
      const news = async () =>
        (await told(c, boss)).filter((n) => n.title === 'A test title').length
      expect(await news()).toBe(12)
      await report(c, 'danger', { subject: 'the real thing' })
      expect(await news()).toBe(13)
    })
  })

  it('what was dealt with stays quiet for as long as it should', async () => {
    await withTx(async (c) => {
      const boss = await staff(c, 'platform_admin')
      await report(c, 'warning')
      const first = await incident(c, 'test_kind', 'someone')
      await callJson(c, AAL2(boss), `select public.guard_handle($1,'It was me') r`, [first!.id])
      await report(c, 'warning', { quiet: '7 days' })
      expect((await incident(c, 'test_kind', 'someone'))!.status).toBe('handled')
      await report(c, 'warning')
      expect((await incident(c, 'test_kind', 'someone'))!.status).toBe('open')
      expect(
        (await callFails(c, AAL2(boss), `select public.guard_handle($1,null)`, [first!.id]))
          .message,
      ).toBe('incident_gone')
    })
  })

  it('never stands in the way: when its words cannot be written, the work goes on and the failure is seen', async () => {
    await withTx(async (c) => {
      await c.query(
        `select app_private.guard_report('test_kind','terrible','x','A test title','Something happened.')`,
      )
      expect(
        await num(
          c,
          `select count(*) n from public.notification_errors where event_key='guard:test_kind'`,
        ),
      ).toBe(1)
    })
  })

  it('hears about a new member of the team, a changed setting about money and a payment that does not fit', async () => {
    await withTx(async (c) => {
      const boss = await staff(c, 'platform_admin')
      const x = await paidOrder(c)
      const cust = await createUser(c, 'cust')
      await callJson(c, AAL2(boss), `select public.grant_role($1,'support_agent') r`, [cust])
      expect(await incident(c, 'new_team_member', `${cust}:support_agent`)).toMatchObject({
        level: 'warning',
      })
      await callJson(
        c,
        AAL2(boss),
        `select public.set_platform_setting('vendor_commission_bps','700'::jsonb,'A new price') r`,
      )
      expect((await incident(c, 'money_setting', 'vendor_commission_bps'))!.story).toContain('700')
      await c.query(
        `insert into public.reconciliation_flags (order_id, reason, details) values ($1,'amount_mismatch','{"received_kobo": 100, "expected_kobo": 300000}')`,
        [x.order],
      )
      expect(await incident(c, 'wrong_amount', x.order)).toMatchObject({ level: 'danger' })
    })
  })
})

describe('money that is held back', () => {
  it('a part or all of a shop’s money: only the rest can be paid, until it is set free', async () => {
    await withTx(async (c) => {
      const x = await shopWithMoney(c)
      const all = await balance(c, x.vendor)
      expect(all).toBe(286500)
      await c.query(
        `select app_private.hold_money($1,null,$2,$3::bigint,'Order came from the shop''s own phone')`,
        [x.vendor, x.order, 100000],
      )
      expect((await callFails(c, AAL2(x.finance), PAY_SHOP, [x.vendor, all])).message).toBe(
        'money_held',
      )
      await callJson(c, AAL2(x.finance), PAY_SHOP, [x.vendor, all - 100000])
      expect((await callFails(c, AAL2(x.finance), PAY_SHOP, [x.vendor, 1])).message).toBe(
        'money_held',
      )
      const hold = (
        await c.query(`select id from app_private.money_holds where vendor_id=$1`, [x.vendor])
      ).rows[0].id
      const LIFT = `select public.guard_lift_hold($1) r`
      await only(c, [AAL2(x.finance), AAL2(x.owner), AAL1(x.boss), null], LIFT, [hold])
      await callJson(c, AAL2(x.boss), LIFT, [hold])
      expect((await callFails(c, AAL2(x.boss), LIFT, [hold])).message).toBe('hold_gone')
      await callJson(c, AAL2(x.finance), PAY_SHOP, [x.vendor, 100000])
      // what a person set free is not held again for the same order
      await c.query(
        `select app_private.hold_money($1,null,$2,$3::bigint,'Order came from the shop''s own phone')`,
        [x.vendor, x.order, 100000],
      )
      expect(
        await num(
          c,
          `select count(*) n from app_private.money_holds where vendor_id=$1 and lifted_at is null`,
          [x.vendor],
        ),
      ).toBe(0)
    })
  })

  it('finance can hold a shop or a rider by hand, with a reason; only an administrator lets go', async () => {
    await withTx(async (c) => {
      const x = await shopWithMoney(c)
      const r = await mkRider(c)
      const HOLD = `select public.guard_hold($1,$2,$3) r`
      const support = await staff(c, 'support_agent')
      await only(c, [AAL2(support), AAL2(x.owner), AAL2(r.id), null], HOLD, [
        x.vendor,
        null,
        'Waiting for a call',
      ])
      expect((await callFails(c, AAL2(x.finance), HOLD, [x.vendor, null, 'hm'])).message).toMatch(
        /a reason is required/,
      )
      for (const pair of [
        [null, null],
        [x.vendor, r.id],
        [r.id, null],
      ])
        expect(
          (await callFails(c, AAL2(x.finance), HOLD, [...pair, 'Waiting for a call'])).message,
        ).toMatch(/unknown account/)
      for (let i = 0; i < 2; i++)
        await callJson(c, AAL2(x.finance), HOLD, [x.vendor, null, 'Waiting for a call'])
      await callJson(c, AAL2(x.finance), HOLD, [null, r.id, 'Waiting for a call'])
      expect((await callFails(c, AAL2(x.boss), PAY_SHOP, [x.vendor, 1])).message).toBe('money_held')
      const page = await callJson(c, AAL2(x.boss), `select public.guard_overview() r`)
      const mine = (page.holds as { who_id: string; by_guard: boolean }[]).filter((h) =>
        [x.vendor, r.id].includes(h.who_id),
      )
      expect(mine).toHaveLength(2)
      expect(mine.every((h) => !h.by_guard)).toBe(true)
    })
  })

  it('the pages of the shop and the rider show finance what stands in the way', async () => {
    await withTx(async (c) => {
      const x = await shopWithMoney(c)
      await callJson(
        c,
        AAL2(x.finance),
        `select public.guard_hold($1,null,'Waiting for a call') r`,
        [x.vendor],
      )
      const name = (await c.query(`select name from public.vendors where id=$1`, [x.vendor]))
        .rows[0].name as string
      const list = await callJson(c, AAL2(x.finance), `select public.admin_shop_pay($1) r`, [name])
      const row = (list.rows as { vendor_id: string }[]).find((v) => v.vendor_id === x.vendor)
      expect(row).toMatchObject({ held_kobo: 286500, held_why: 'Waiting for a call' })
    })
  })

  it('a changed bank account is not paid before its time', async () => {
    await withTx(async (c) => {
      const x = await shopWithMoney(c)
      const SAVE = `select public.vendor_save_bank($1,'057','Zenith Bank',$2,$3,'Ada Stores') r`
      const cipher = `v1.k1.${'A'.repeat(16)}.${'B'.repeat(40)}`
      await callJson(c, AAL2(x.owner), SAVE, [x.vendor, cipher, '6789'])
      await callJson(c, AAL2(x.owner), SAVE, [x.vendor, cipher, '4321'])
      expect((await callFails(c, AAL2(x.finance), PAY_SHOP, [x.vendor, 1000])).message).toBe(
        'bank_too_new',
      )
      await c.query(`update public.vendor_bank_accounts set ready_at = now() where vendor_id=$1`, [
        x.vendor,
      ])
      await callJson(c, AAL2(x.finance), PAY_SHOP, [x.vendor, 1000])
    })
  })

  it('Paystack does not send a held shop its share, a new bank account neither, and nobody when payouts are stopped', async () => {
    await withTx(async (c) => {
      const x = await shopWithMoney(c)
      await setSetting(c, 'payment_split_enabled', true)
      await c.query(
        `insert into public.vendor_bank_accounts (vendor_id, bank_code, bank_name, account_name, account_cipher, account_last4, verified_by, paystack_subaccount_code)
         values ($1,'057','Zenith Bank','Ada Stores',$2,'6789',$3,'ACCT_test123')`,
        [x.vendor, `v1.k1.${'A'.repeat(16)}.${'B'.repeat(40)}`, x.owner],
      )
      await addToCart(c, AAL2(x.cust), x.products[0]!, 1)
      const { createOrderAs } = await import('./helpers')
      const order = await createOrderAs(c, AAL2(x.cust), 'pickup', null)
      const shares = async () =>
        (
          await c.query(`select app_private.payment_group_for($1, array[$2]::uuid[]) r`, [
            x.cust,
            order,
          ])
        ).rows[0].r.split_shares as unknown[]
      expect(await shares()).toHaveLength(1)
      await c.query(
        `update public.vendor_bank_accounts set ready_at = now() + interval '1 day' where vendor_id=$1`,
        [x.vendor],
      )
      expect(await shares()).toHaveLength(0)
      await c.query(`update public.vendor_bank_accounts set ready_at = null where vendor_id=$1`, [
        x.vendor,
      ])
      await callJson(c, AAL2(x.boss), `select public.guard_hold($1,null,'Waiting for a call') r`, [
        x.vendor,
      ])
      expect(await shares()).toHaveLength(0)
      await c.query(`update app_private.money_holds set lifted_at = now() where vendor_id=$1`, [
        x.vendor,
      ])
      expect(await shares()).toHaveLength(1)
      await callJson(c, AAL2(x.boss), `select public.guard_stop('payouts','Something is wrong') r`)
      expect(await shares()).toHaveLength(0)
    })
  })
})

describe('the emergency stops', () => {
  it('stop payouts and refunds at once; only an administrator with a fresh code starts them again', async () => {
    await withTx(async (c) => {
      const x = await shopWithMoney(c)
      const STOP = `select public.guard_stop($1,$2) r`
      const START = `select public.guard_start($1) r`
      await only(c, [AAL2(x.finance), AAL2(x.owner), AAL1(x.boss), null], STOP, [
        'payouts',
        'Something is wrong',
      ])
      for (const [what, why, message] of [
        ['shop', 'Something is wrong', /invalid_choice/],
        [null, 'Something is wrong', /invalid_choice/],
        ['payouts', 'hm', /a reason is required/],
      ] as const)
        expect((await callFails(c, AAL2(x.boss), STOP, [what, why])).message).toMatch(message)

      await callJson(c, AAL2(x.boss), STOP, ['payouts', 'Something is wrong'])
      await callJson(c, AAL2(x.boss), STOP, ['refunds', 'Something is wrong'])
      expect((await callFails(c, AAL2(x.finance), PAY_SHOP, [x.vendor, 1000])).message).toBe(
        'payouts_stopped',
      )
      expect((await callFails(c, AAL2(x.finance), SEND_BACK, sendBackArgs(x.order))).message).toBe(
        'refunds_stopped',
      )
      await only(c, [AAL2(x.finance), null], START, ['payouts'])
      const old = await as(c, AAL2(x.boss), async () => {
        await c.query(`select set_config('request.jwt.claims', $1, true)`, [
          JSON.stringify(claimsOf(AAL2(x.boss), 45)),
        ])
        return failure(c, START, ['payouts'])
      })
      expect(old.message).toBe('code_again')
      await callJson(c, AAL2(x.boss), START, ['payouts'])
      await callJson(c, AAL2(x.boss), START, ['refunds'])
      expect((await callFails(c, AAL2(x.boss), START, ['refunds'])).message).toBe('stop_gone')
      await callJson(c, AAL2(x.finance), PAY_SHOP, [x.vendor, 1000])
      await sendBack(c, x.finance, x.order)
      expect((await incident(c, 'stopped', 'payouts'))!.status).toBe('handled')
    })
  })

  it('one person sends back only so much in a day, and the owner hears when somebody tries more', async () => {
    await withTx(async (c) => {
      const x = await paidOrder(c)
      const [one, two] = [await staff(c, 'finance_admin'), await staff(c, 'finance_admin')]
      await setSetting(c, 'staff_refund_day_kobo', 250000)
      await sendBack(c, one, x.order, { amount: 200000 })
      expect(
        (await callFails(c, AAL2(one), SEND_BACK, sendBackArgs(x.order, { amount: 60000 })))
          .message,
      ).toBe('refund_day_limit')
      // what could not be sent leaves nothing behind, and somebody else can still do it
      await sendBack(c, two, x.order, { amount: 60000 })
      await svc(c, () => c.query(`select public.guard_refund_limit($1,$2)`, [one, x.order]))
      expect(await incident(c, 'refund_limit', one)).toMatchObject({ level: 'danger' })
    })
  })
})

describe('messages from Paystack', () => {
  const dispute = (
    c: PoolClient,
    ref: string,
    o: { id?: string; status?: string; resolution?: string | null } = {},
  ) =>
    svc(
      c,
      async () =>
        (
          await c.query(
            `select public.payment_dispute($1,$2,$3,$4,$5, now() + interval '16 hours') r`,
            [
              o.id ?? 'dispute-1',
              ref,
              300000,
              o.status ?? 'awaiting-merchant-feedback',
              o.resolution ?? null,
            ],
          )
        ).rows[0].r as string,
    )

  it('a bank wants the money back: the shop’s part is held, and free again when the dispute is won', async () => {
    await withTx(async (c) => {
      const x = await shopWithMoney(c)
      const ref = await reference(c, x.order)
      expect(await dispute(c, ref)).toBe('open')
      await dispute(c, ref) // Paystack reminds
      expect(await incident(c, 'dispute', 'dispute-1')).toMatchObject({
        level: 'danger',
        times: 2,
        link: `/admin/orders/${x.order}`,
      })
      expect((await told(c, x.boss)).map((n) => n.title)).toContain(
        'A bank asks for a customer’s money back'.replace('’', "'"),
      )
      expect((await callFails(c, AAL2(x.finance), PAY_SHOP, [x.vendor, 1000])).message).toBe(
        'money_held',
      )
      expect(await dispute(c, ref, { status: 'resolved', resolution: 'declined' })).toBe('closed')
      await callJson(c, AAL2(x.finance), PAY_SHOP, [x.vendor, 1000])
    })
  })

  it('a lost dispute keeps the shop’s money until a person decides', async () => {
    await withTx(async (c) => {
      const x = await shopWithMoney(c)
      const ref = await reference(c, x.order)
      await dispute(c, ref)
      await dispute(c, ref, { status: 'resolved', resolution: 'merchant-accepted' })
      expect((await callFails(c, AAL2(x.finance), PAY_SHOP, [x.vendor, 1000])).message).toBe(
        'money_held',
      )
    })
  })

  it('a dispute about a payment Creed does not know holds nobody’s money', async () => {
    await withTx(async (c) => {
      const before = await num(c, `select count(*) n from app_private.money_holds`)
      expect(await dispute(c, 'not-one-of-ours', { id: 'dispute-9' })).toBe('open')
      expect(await num(c, `select count(*) n from app_private.money_holds`)).toBe(before)
      expect((await incident(c, 'dispute', 'dispute-9'))!.story).toContain('that we do not know')
    })
  })

  it('ten false messages in an hour are reported, one is not', async () => {
    await withTx(async (c) => {
      await c.query(`delete from app_private.guard_signals where kind='forged_payment'`)
      await c.query(`delete from app_private.guard_incidents where kind='forged_payments'`)
      const forged = () => svc(c, () => c.query(`select public.payment_forged('place-12345')`))
      for (let i = 0; i < 9; i++) await forged()
      expect(await incident(c, 'forged_payments', 'paystack')).toBeUndefined()
      await forged()
      expect(await incident(c, 'forged_payments', 'paystack')).toMatchObject({ level: 'warning' })
    })
  })

  it('a key that Paystack turns away is reported at once, one line for each thing it could not do', async () => {
    await withTx(async (c) => {
      const x = await shopWithMoney(c)
      const refused = (what: string, answer: string) =>
        svc(c, () => c.query(`select public.payment_key_refused($1,$2)`, [what, answer]))
      await refused('pay', 'Invalid key')
      await refused('pay', 'Invalid key')
      expect(await incident(c, 'payment_key', 'pay')).toMatchObject({ level: 'danger', times: 2 })
      expect((await incident(c, 'payment_key', 'pay'))!.story).toContain(
        'take a payment, and Paystack answered: "Invalid key"',
      )
      expect((await told(c, x.boss)).map((n) => n.title)).toContain(
        "Paystack turns Creed's key away",
      )
      await refused('refund', '')
      expect((await incident(c, 'payment_key', 'refund'))!.story).toContain('"no reason"')
      await refused('bank', 'x')
      expect(await incident(c, 'payment_key', 'bank')).toMatchObject({ level: 'warning' })
      await expect(refused('nonsense', 'x')).rejects.toThrow('invalid_choice')
    })
  })
})

describe('the page', () => {
  it('is for administrators only, and what it keeps cannot be read or written by anybody else', async () => {
    await withTx(async (c) => {
      const [boss, finance, support, cust] = [
        await staff(c, 'platform_admin'),
        await staff(c, 'finance_admin'),
        await staff(c, 'support_agent'),
        await createUser(c, 'cust'),
      ]
      const calls: [string, unknown[]][] = [
        [`select public.guard_overview()`, []],
        [`select public.guard_handle(1,null)`, []],
        [`select public.guard_handle_alike('a_kind','note',now(),null)`, []],
        [`select public.guard_lift_block(gen_random_uuid())`, []],
        [`select public.guard_lift_hold(gen_random_uuid())`, []],
        [`select public.guard_stop('payouts','Something is wrong')`, []],
        [`select public.guard_start('payouts')`, []],
        [`select public.guard_check_now()`, []],
        [`select public.guard_accept_rules()`, []],
      ]
      for (const [sql, params] of calls)
        await only(c, [AAL2(finance), AAL2(support), AAL2(cust), AAL1(boss), null], sql, params)
      for (const table of [
        'guard_signals',
        'guard_blocks',
        'guard_modes',
        'guard_incidents',
        'money_holds',
        'guard_checks',
        'guard_state',
        'payment_disputes',
        'known_devices',
        'sign_in_codes',
        'team_invites',
        'account_locks',
      ])
        for (const who of [AAL2(boss), AAL2(cust), null])
          for (const sql of [
            `select * from app_private.${table}`,
            `delete from app_private.${table}`,
          ])
            expect((await callFails(c, who, sql)).code, sql).toBe(PRIV_DENIED)
      await callJson(c, AAL2(boss), `select public.guard_overview() r`)
    })
  })

  it('counts the signatures somebody draws for another person, and tells the team when it goes on', async () => {
    await withTx(async (c) => {
      const [boss, rider, buyer, seller] = [
        await staff(c, 'platform_admin'),
        await createUser(c, 'rider'),
        await createUser(c, 'buyer'),
        await createUser(c, 'seller'),
      ]
      const { order } = await paidOrder(c)
      await c.query(`delete from app_private.rate_limits where key like 'guard:told:%'`)
      const draw = async (of: string, by: string) =>
        (await svc(c, () => c.query(`select public.signature_try($1,$2,$3) r`, [order, of, by])))
          .rows[0].r
      for (let i = 0; i < 12; i++) expect(await draw(buyer, rider)).toBe(true)
      expect(await incident(c, 'signatures', order)).toBeUndefined()
      expect(await draw(buyer, rider)).toBe(false)
      expect(await draw(buyer, seller)).toBe(false) // not on somebody else's phone either
      expect(await draw(rider, seller)).toBe(true) // the rider's own signature at the shop is another matter
      expect(await incident(c, 'signatures', order)).toMatchObject({ level: 'warning', times: 2 })
      expect((await notesOf(c, boss)).map((n) => n.title)).toContain(
        'Somebody may be copying a signature',
      )
      for (const who of [AAL2(boss), AAL2(rider), null])
        expect(
          (await callFails(c, who, `select public.signature_try($1,$2,$3)`, [order, buyer, rider]))
            .code,
        ).toBe(PRIV_DENIED)
    })
  })

  it('never shows an internet address, not even its fingerprint', async () => {
    await withTx(async (c) => {
      const boss = await staff(c, 'platform_admin')
      const place = 'c0ffee'.repeat(8)
      await c.query(`select app_private.block_place($1,'Guessed codes')`, [place])
      await report(c, 'warning', { subject: place })
      const page = await callJson(c, AAL2(boss), `select public.guard_overview() r`)
      expect(JSON.stringify(page)).not.toContain(place)
      const block = (page.blocks as { id: string; reason: string }[]).find(
        (b) => b.reason === 'Guessed codes',
      )
      const LIFT = `select public.guard_lift_block($1) r`
      await callJson(c, AAL2(boss), LIFT, [block!.id])
      expect((await callFails(c, AAL2(boss), LIFT, [block!.id])).message).toBe('block_gone')
      expect((await c.query(`select app_private.place_blocked($1) r`, [place])).rows[0].r).toBe(
        false,
      )
    })
  })

  it('settles many of the same kind at once, but never a danger and never what nobody has seen yet', async () => {
    await withTx(async (c) => {
      const boss = await staff(c, 'platform_admin')
      const ALIKE = `select public.guard_handle_alike('test_kind',$1,$2,'All fine') r`
      for (let i = 0; i < 20; i++) await report(c, 'note', { subject: `one ${i}` })
      await report(c, 'danger', { subject: 'bad' })
      const page = await callJson(c, AAL2(boss), `select public.guard_overview() r`)
      const mine = (page.open as { kind: string; level: string; alike: number }[]).filter(
        (i) => i.kind === 'test_kind',
      )
      // twelve of them on the page, each says how many there are
      expect(mine.filter((i) => i.level === 'note')).toHaveLength(12)
      expect(mine.find((i) => i.level === 'note')!.alike).toBe(20)
      const seen = (await c.query(`select now()::text t`)).rows[0].t as string
      await c.query(
        `update app_private.guard_incidents set last_at = now() + interval '1 minute' where kind='test_kind' and subject='one 7'`,
      )
      expect(await callJson(c, AAL2(boss), ALIKE, ['note', seen])).toBe(19)
      expect((await incident(c, 'test_kind', 'one 7'))!.status).toBe('open')
      expect((await callFails(c, AAL2(boss), ALIKE, ['danger', seen])).message).toBe(
        'incident_gone',
      )
      expect((await incident(c, 'test_kind', 'bad'))!.status).toBe('open')
    })
  })
})

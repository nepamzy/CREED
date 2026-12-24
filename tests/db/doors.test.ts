import { createHash } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  AAL2,
  PRIV_DENIED,
  as,
  claimsOf,
  createUser,
  failure,
  giveRole,
  mkVendor,
  pool,
  removeCustomerRole,
  setSetting,
  svc,
  withTx,
} from './helpers'
import { callFails, callJson, mkRider } from './rider-helpers'
import { notesOf } from './notif-helpers'

afterAll(async () => {
  await pool.end()
})

/** A 64-character fingerprint, like the app makes them for phones, codes and links. */
const mark = (s: string) => createHash('sha256').update(s).digest('hex')
const HOME = 'place-home-0001'
const THIEF = 'place-thief-001'
const PHONE = mark('my own phone')
const OTHER = mark('a phone nobody knows')

const emailOf = async (c: PoolClient, id: string) =>
  (await c.query(`select email from auth.users where id=$1`, [id])).rows[0].email as string
const ask = async <T>(c: PoolClient, sql: string, params: unknown[]) =>
  svc(c, async () => (await c.query(sql, params)).rows[0].r as T)

type Knock = { go: boolean; user: string | null; known: boolean; careful: boolean }
const knock = (c: PoolClient, email: string, place = HOME, device: string | null = null) =>
  ask<Knock>(c, `select public.door_knock($1,$2,$3) r`, [email, place, device])
const wrong = (c: PoolClient, email: string, user: string | null, place = THIEF, device = OTHER) =>
  svc(c, () => c.query(`select public.door_wrong($1,$2,$3,$4)`, [email, user, place, device]))
const right = (
  c: PoolClient,
  user: string,
  o: { place?: string; device?: string; mail?: boolean; typed?: string; code?: string } = {},
) =>
  ask<string>(c, `select public.door_right($1,$2,$3,'Chrome on Android',$4,$5,$6) r`, [
    user,
    o.place ?? HOME,
    o.device ?? OTHER,
    o.mail ?? true,
    o.typed ?? null,
    o.code ?? mark('123456'),
  ])
const knows = (c: PoolClient, user: string, device = PHONE, days = 30) =>
  c.query(
    `insert into app_private.known_devices (user_id, device, name, first_at, last_at) values ($1,$2,'My phone', now() - make_interval(days => $3), now())`,
    [user, device, days],
  )
/** Somebody without an authenticator app, as nearly everybody is. */
const plain = (c: PoolClient, label = 'cust') => createUser(c, label, { mfa: false })
const signals = async (c: PoolClient, kind: string, account: string) =>
  Number(
    (
      await c.query(
        `select count(*) n from app_private.guard_signals where kind=$1 and account=$2`,
        [kind, account],
      )
    ).rows[0].n,
  )
const block = (c: PoolClient, place = THIEF, accounts = false) =>
  c.query(
    `insert into app_private.guard_blocks (place, reason, accounts, until) values ($1,'Tried passwords on many accounts',$2, now() + interval '1 hour')`,
    [place, accounts],
  )
/** What other tests and stories told the owner in this hour does not count here. */
const quiet = (c: PoolClient) =>
  c.query(`delete from app_private.rate_limits where key like 'guard:told:%'`)
const alarm = (c: PoolClient) =>
  c.query(
    `insert into app_private.guard_modes (what, reason, until) values ('alarm','Very many wrong passwords', now() + interval '30 minutes')
     on conflict (what) do update set until = excluded.until`,
  )

describe('signing in', () => {
  it('counts the tries of strangers, and never shuts the owner out of their own phone', async () => {
    await withTx(async (c) => {
      const id = await plain(c)
      const email = await emailOf(c, id)
      await knows(c, id)
      // five tries in fifteen minutes for everybody else together, wherever they are
      for (let i = 0; i < 5; i++)
        expect((await knock(c, email, `place-somewhere-${i}`, OTHER)).go).toBe(true)
      expect((await knock(c, email, 'place-somewhere-9', OTHER)).go).toBe(false)
      expect((await knock(c, email.toUpperCase(), HOME, null)).go).toBe(false)
      // the owner's own phone has a counter of its own
      const mine = await knock(c, email, HOME, PHONE)
      expect(mine).toEqual({ go: true, user: id, known: true, careful: false })
      for (let i = 0; i < 9; i++) await knock(c, email, HOME, PHONE)
      expect((await knock(c, email, HOME, PHONE)).go).toBe(false)
    })
  })

  it('counts names nobody has as well, so that nobody finds out who has an account', async () => {
    await withTx(async (c) => {
      const nobody = 'nobody-at-all@example.test'
      for (let i = 0; i < 5; i++)
        expect(await knock(c, nobody)).toMatchObject({ go: true, user: null, known: false })
      expect((await knock(c, nobody)).go).toBe(false)
    })
  })

  it('the right password on a known phone opens the door and takes the try back', async () => {
    await withTx(async (c) => {
      const id = await plain(c)
      const email = await emailOf(c, id)
      await knows(c, id)
      for (let i = 0; i < 25; i++) {
        expect((await knock(c, email, HOME, PHONE)).go).toBe(true)
        expect(await right(c, id, { device: PHONE })).toBe('go')
      }
    })
  })

  it('a customer comes in on a new phone with the password, and Creed remembers the phone', async () => {
    await withTx(async (c) => {
      const id = await plain(c)
      expect(await right(c, id)).toBe('new')
      expect(await right(c, id)).toBe('go')
      expect(await signals(c, 'signed_in', id)).toBe(2)
    })
  })

  it('a shop or a rider needs the code from their own email on a new phone', async () => {
    await withTx(async (c) => {
      const owner = await plain(c, 'owner')
      await mkVendor(c, { owner })
      const bike = await plain(c, 'bike')
      await giveRole(c, bike, 'rider')
      for (const id of [owner, bike]) {
        expect(await right(c, id, { code: mark('111111') })).toBe('code')
        // a second mail only after a minute
        expect(await right(c, id, { code: mark('222222') })).toBe('code_wait')
        expect(await right(c, id, { typed: mark('999999') })).toBe('code_wrong')
        // a code belongs to the phone that asked for it
        expect(await right(c, id, { device: mark('third'), typed: mark('111111') })).toBe(
          'code_over',
        )
        expect(await right(c, id, { typed: mark('111111') })).toBe('new')
        expect(await right(c, id)).toBe('go')
        // and works once
        await c.query(`delete from app_private.known_devices where user_id=$1`, [id])
        expect(await right(c, id, { typed: mark('111111') })).toBe('code_over')
      }
    })
  })

  it('five wrong codes and the code is dead; an old one is dead as well', async () => {
    await withTx(async (c) => {
      const owner = await plain(c, 'owner')
      await mkVendor(c, { owner })
      expect(await right(c, owner, { code: mark('111111') })).toBe('code')
      for (let i = 0; i < 5; i++)
        expect(await right(c, owner, { typed: mark(`guess ${i}`) })).toBe('code_wrong')
      expect(await right(c, owner, { typed: mark('111111') })).toBe('code_over')
      expect(await signals(c, 'wrong_code', owner)).toBe(5)

      await c.query(`update app_private.sign_in_codes set sent_at = now() - interval '2 minutes'`)
      expect(await right(c, owner, { code: mark('333333') })).toBe('code')
      await c.query(`update app_private.sign_in_codes set expires_at = now() - interval '1 second'`)
      expect(await right(c, owner, { typed: mark('333333') })).toBe('code_over')
    })
  })

  it('sends at most five codes an hour, so nobody fills a mailbox', async () => {
    await withTx(async (c) => {
      const owner = await plain(c, 'owner')
      await mkVendor(c, { owner })
      for (let i = 0; i < 5; i++) {
        await c.query(`update app_private.sign_in_codes set sent_at = now() - interval '2 minutes'`)
        expect(await right(c, owner)).toBe('code')
      }
      await c.query(`update app_private.sign_in_codes set sent_at = now() - interval '2 minutes'`)
      expect(await right(c, owner)).toBe('code_many')
    })
  })

  it('without a way to send email nobody is asked for a code they cannot get', async () => {
    await withTx(async (c) => {
      const owner = await plain(c, 'owner')
      await mkVendor(c, { owner })
      expect(await right(c, owner, { mail: false })).toBe('new')
    })
  })

  it('a customer is asked for a code when somebody was guessing, from a blocked address, and during an attack', async () => {
    await withTx(async (c) => {
      const [guessed, there, attacked, calm] = [
        await plain(c),
        await plain(c),
        await plain(c),
        await plain(c),
      ]
      const email = await emailOf(c, guessed)
      for (let i = 0; i < 3; i++) await wrong(c, email, guessed)
      expect(await right(c, guessed)).toBe('new') // the same phone that slipped three times is the owner's
      await c.query(`delete from app_private.known_devices where user_id=$1`, [guessed])
      expect(await right(c, guessed, { device: mark('another phone') })).toBe('code')

      await block(c)
      expect((await knock(c, await emailOf(c, there), THIEF, OTHER)).careful).toBe(true)
      expect(await right(c, there, { place: THIEF })).toBe('code')
      expect(await right(c, calm)).toBe('new')

      await alarm(c)
      expect(await right(c, attacked)).toBe('code')
      // whoever signed in on this phone before notices nothing of all that
      expect(await right(c, calm, { place: THIEF })).toBe('go')
    })
  })

  it('people with an authenticator app show its code instead, and the team is never let in as known without it', async () => {
    await withTx(async (c) => {
      const owner = await createUser(c, 'owner')
      await mkVendor(c, { owner })
      const boss = await plain(c, 'boss')
      await giveRole(c, boss, 'platform_admin')
      for (const id of [owner, boss]) {
        expect(await right(c, id)).toBe('go')
        const known = await c.query(`select 1 from app_private.known_devices where user_id=$1`, [
          id,
        ])
        expect(known.rowCount).toBe(0)
      }
    })
  })

  it('a confirmation link finds its account, whichever way the sign-in service keeps it', async () => {
    await withTx(async (c) => {
      const id = await plain(c)
      await c.query(
        `update auth.users set email_confirmed_at=null, confirmation_sent_at=now() where id=$1`,
        [id],
      )
      await c.query(
        `insert into auth.one_time_tokens (id, user_id, token_type, token_hash, link_token_hash, relates_to)
         values (gen_random_uuid(), $1, 'confirmation_token', 'mark-of-the-code', 'key-in-the-link', 'x')`,
        [id],
      )
      const find = async (token: string) =>
        (await c.query(`select public.door_link($1) ->> 'id' id`, [token])).rows[0].id
      expect(await find('mark-of-the-code')).toBe(id)
      expect(await find('key-in-the-link')).toBe(id)
      expect(await find('something else')).toBeNull()
      // too late, or used already
      await c.query(
        `update auth.users set confirmation_sent_at=now() - interval '2 hours' where id=$1`,
        [id],
      )
      expect(await find('key-in-the-link')).toBeNull()
      await c.query(
        `update auth.users set confirmation_sent_at=now(), email_confirmed_at=now() where id=$1`,
        [id],
      )
      expect(await find('key-in-the-link')).toBeNull()
    })
  })

  it('a locked account stays shut, whatever is right', async () => {
    await withTx(async (c) => {
      const id = await plain(c)
      await knows(c, id)
      await c.query(`select app_private.lock_account($1,'Tried something')`, [id])
      expect(await right(c, id, { device: PHONE })).toBe('locked')
    })
  })

  it('none of the door’s functions answers anybody but the app', async () => {
    await withTx(async (c) => {
      const id = await plain(c)
      const calls: [string, unknown[]][] = [
        [`select public.door_knock('a@example.test','place-12345',null)`, []],
        [`select public.door_wrong('a@example.test',$1,'place-12345',null)`, [id]],
        [`select public.door_right($1,'place-12345',null,'x',true,null,null)`, [id]],
        [`select public.door_remember($1,$2,'x')`, [id, PHONE]],
        [`select public.door_wrong_authenticator($1,'place-12345',$2)`, [id, PHONE]],
        [`select public.door_account('a@example.test',null)`, []],
        [`select public.door_link('x')`, []],
        [`select public.door_wrong_code('place-12345',$1)`, [PHONE]],
        [`select public.door_take_over($1)`, [id]],
        [`select public.door_opened($1,'place-12345',$2)`, [id, PHONE]],
        [`select public.door_new_password($1,$2,'x')`, [id, PHONE]],
        [`select public.password_reset_issue($1,$2,$2)`, [id, PHONE]],
        [`select public.password_reset_check($1,$2,'place-12345')`, [id, PHONE]],
        [`select public.password_reset_look($1)`, [PHONE]],
        [`select public.password_reset_link($1)`, [PHONE]],
        [`select public.guard_run()`, []],
        [`select public.payment_forged('place-12345')`, []],
        [`select public.payment_key_refused('pay','x')`, []],
        [`select public.payment_dispute('1','r',1,'pending',null,null)`, []],
        [`select public.guard_refund_limit($1,$1)`, [id]],
      ]
      for (const who of [AAL2(id), null])
        for (const [sql, params] of calls)
          expect((await callFails(c, who, sql, params)).code, sql).toBe(PRIV_DENIED)
    })
  })
})

describe('what the guard makes of wrong passwords', () => {
  it('fifteen names from one address: strangers from there need a code for an hour, then four, then a day', async () => {
    await withTx(async (c) => {
      const boss = await createUser(c, 'boss')
      await giveRole(c, boss, 'platform_admin')
      await quiet(c)
      const spray = async (round: number) => {
        for (let i = 0; i < 15; i++) await wrong(c, `victim-${round}-${i}@example.test`, null)
      }
      const until = async () =>
        Number(
          (
            await c.query(
              `select round(extract(epoch from until - now()) / 3600) h from app_private.guard_blocks where place=$1 order by since desc, until desc limit 1`,
              [THIEF],
            )
          ).rows[0]?.h,
        )
      for (let i = 0; i < 14; i++) await wrong(c, `victim-0-${i}@example.test`, null)
      expect(await until()).toBeNaN()
      await wrong(c, `victim-0-14@example.test`, null)
      expect(await until()).toBe(1)
      const told = (await notesOf(c, boss)).filter((n) => n.link === '/admin/security')
      expect(told.map((n) => n.title)).toContain('Somebody is trying passwords on many accounts')
      expect(told[0]).toMatchObject({ kind: 'safety' })
      // the next ones are longer
      for (const [round, hours] of [
        [1, 4],
        [2, 24],
        [3, 24],
      ] as const) {
        await c.query(
          `update app_private.guard_blocks set until = now() - interval '1 second', since = since - interval '1 minute' where place=$1`,
          [THIEF],
        )
        await spray(round)
        expect(await until()).toBe(hours)
      }
    })
  })

  it('a crowd behind one address that mostly gets in is left alone', async () => {
    await withTx(async (c) => {
      const id = await plain(c)
      await c.query(
        `insert into app_private.guard_signals (kind, place, account) select 'signed_in', $1, $2 from generate_series(1, 40)`,
        [THIEF, id],
      )
      for (let i = 0; i < 20; i++) await wrong(c, `slip-${i}@example.test`, null)
      const n = await c.query(`select 1 from app_private.guard_blocks where place=$1`, [THIEF])
      expect(n.rowCount).toBe(0)
    })
  })

  it('twelve wrong passwords at one account: its owner hears about it, once a day', async () => {
    await withTx(async (c) => {
      const id = await plain(c)
      const email = await emailOf(c, id)
      for (let i = 0; i < 11; i++) await wrong(c, email, id, `place-number-${i}`)
      expect(await notesOf(c, id)).toHaveLength(0)
      for (let i = 0; i < 5; i++) await wrong(c, email, id, `place-number-${20 + i}`)
      const mine = await notesOf(c, id)
      expect(mine).toHaveLength(1)
      expect(mine[0]).toMatchObject({
        kind: 'safety',
        title: 'Somebody is guessing your password',
        link: '/account/security',
      })
      const found = await c.query(
        `select level, times from app_private.guard_incidents where kind='account_guessing' and subject=$1`,
        [id],
      )
      expect(found.rows).toEqual([{ level: 'note', times: 5 }])
    })
  })

  it('at a team account six are enough, and the owner of Creed hears about it', async () => {
    await withTx(async (c) => {
      const [boss, finance] = [await createUser(c, 'boss'), await createUser(c, 'finance')]
      await giveRole(c, boss, 'platform_admin')
      await giveRole(c, finance, 'finance_admin')
      await quiet(c)
      const email = await emailOf(c, finance)
      for (let i = 0; i < 6; i++) await wrong(c, email, finance, `place-number-${i}`)
      expect((await notesOf(c, boss)).map((n) => n.title)).toContain(
        'Somebody is trying to get into a team account',
      )
    })
  })

  it('an attack from many addresses raises the alarm, which ends by itself', async () => {
    await withTx(async (c) => {
      await c.query(`delete from app_private.guard_modes where what='alarm'`)
      await c.query(`delete from app_private.guard_signals`)
      await c.query(
        `insert into app_private.guard_signals (kind, place, subject) select 'wrong_password', 'place-bot-' || g, 'name-' || g from generate_series(1, 149) g`,
      )
      const on = async () =>
        (await c.query(`select app_private.guard_on('alarm') r`)).rows[0].r as boolean
      expect(await on()).toBe(false)
      await wrong(c, 'one-more@example.test', null, 'place-bot-last')
      expect(await on()).toBe(true)
      const found = await c.query(
        `select level from app_private.guard_incidents where kind='attack' and status='open'`,
      )
      expect(found.rows[0]).toEqual({ level: 'danger' })
      await c.query(
        `update app_private.guard_modes set until = now() - interval '1 second' where what='alarm'`,
      )
      expect(await on()).toBe(false)
    })
  })

  it('wrong codes of an authenticator app mean that somebody knows the password', async () => {
    await withTx(async (c) => {
      const id = await createUser(c, 'cust')
      const miss = () =>
        svc(c, () => c.query(`select public.door_wrong_authenticator($1,$2,$3)`, [id, HOME, OTHER]))
      for (let i = 0; i < 4; i++) await miss()
      expect(await notesOf(c, id)).toHaveLength(0)
      await miss()
      expect((await notesOf(c, id))[0]).toMatchObject({ title: 'Somebody may know your password' })
    })
  })

  it('one address cannot fill the table', async () => {
    await withTx(async (c) => {
      await c.query(
        `insert into app_private.guard_signals (kind, place) select 'forged_payment', $1 from generate_series(1, 400)`,
        [THIEF],
      )
      await wrong(c, 'a@example.test', null)
      const n = await c.query(
        `select count(*)::int n from app_private.guard_signals where place=$1`,
        [THIEF],
      )
      expect(n.rows[0].n).toBe(400)
    })
  })
})

describe('opening an account', () => {
  const account = (c: PoolClient, email: string, place: string | null = HOME) =>
    ask<Record<string, unknown> | null>(c, `select public.door_account($1,$2) r`, [email, place])

  it('says whose an address is only to the app, and stops when the owner stops new accounts', async () => {
    await withTx(async (c) => {
      const id = await plain(c)
      const email = await emailOf(c, id)
      expect(await account(c, 'new@example.test')).toBeNull()
      expect(await account(c, ` ${email.toUpperCase()} `)).toMatchObject({ id, waiting: false })
      await c.query(`update auth.users set email_confirmed_at = null where id=$1`, [id])
      expect(await account(c, email)).toMatchObject({ id, waiting: true })
      await c.query(
        `insert into app_private.guard_modes (what, reason) values ('accounts','Too many false ones') on conflict (what) do nothing`,
      )
      expect(await account(c, 'new@example.test')).toEqual({ closed: true })
      // a question about an account that is there goes on
      expect(await account(c, email, null)).toMatchObject({ id })
    })
  })

  it('from an address full of false accounts only twenty an hour come through', async () => {
    await withTx(async (c) => {
      await block(c, THIEF, true)
      for (let i = 0; i < 20; i++)
        expect(await account(c, `new-${i}@example.test`, THIEF)).toBeNull()
      expect(await account(c, 'new-21@example.test', THIEF)).toEqual({
        closed: true,
        crowded: true,
      })
      expect(await account(c, 'elsewhere@example.test', HOME)).toBeNull()
    })
  })

  it('whoever opens an account over an unconfirmed one gets nothing the other left there', async () => {
    await withTx(async (c) => {
      const r = await mkRider(c)
      await knows(c, r.id)
      const TAKE = `select public.door_take_over($1)`
      expect((await svc(c, () => failure(c, TAKE, [r.id]))).code).toBe(PRIV_DENIED) // a confirmed account is never taken over
      await c.query(`update auth.users set email_confirmed_at = null where id=$1`, [r.id])
      await svc(c, () => c.query(TAKE, [r.id]))
      const left = await c.query(
        `select (select count(*) from public.rider_profiles where user_id=$1)::int riders,
                (select count(*) from app_private.known_devices where user_id=$1)::int devices,
                (select count(*) from public.role_assignments where user_id=$1 and role='rider')::int roles`,
        [r.id],
      )
      expect(left.rows[0]).toEqual({ riders: 0, devices: 0, roles: 0 })
    })
  })
})

describe('a forgotten password', () => {
  const issue = (c: PoolClient, id: string, code = '11112222', link = 'the link') =>
    svc(c, () =>
      c.query(`select public.password_reset_issue($1,$2,$3)`, [id, mark(code), mark(link)]),
    )
  const check = (c: PoolClient, id: string, code: string, place = HOME) =>
    ask<string>(c, `select public.password_reset_check($1,$2,$3) r`, [id, mark(code), place])
  const link = (c: PoolClient, text = 'the link') =>
    ask<string | null>(c, `select public.password_reset_link($1) r`, [mark(text)])

  it('the code works once and takes the link with it; five wrong ones kill it', async () => {
    await withTx(async (c) => {
      const id = await plain(c)
      expect(await check(c, id, '11112222')).toBe('invalid')
      await issue(c, id)
      expect(await check(c, id, '00000000')).toBe('invalid')
      expect(await check(c, id, '11112222')).toBe('ok')
      expect(await check(c, id, '11112222')).toBe('invalid')
      expect(await link(c)).toBeNull()

      await issue(c, id, '33334444')
      for (let i = 0; i < 5; i++) expect(await check(c, id, `0000000${i}`)).toBe('invalid')
      expect(await check(c, id, '33334444')).toBe('locked')
    })
  })

  it('after ten wrong codes in a day, and from a blocked address, only the link works', async () => {
    await withTx(async (c) => {
      const id = await plain(c)
      for (const round of [1, 2]) {
        await issue(c, id, `9999000${round}`)
        for (let i = 0; i < 5; i++) await check(c, id, `1000000${i}`, `place-round-${round}`)
      }
      await issue(c, id, '55556666')
      expect(await check(c, id, '55556666')).toBe('link_only')
      expect(await link(c)).toBe(id)

      const two = await plain(c)
      await issue(c, two, '77778888', 'second link')
      await block(c)
      expect(await check(c, two, '77778888', THIEF)).toBe('link_only')
      expect(await check(c, two, '77778888', HOME)).toBe('ok')
    })
  })

  it('the link shows whose it is without being used up, works once, and dies after an hour', async () => {
    await withTx(async (c) => {
      const id = await plain(c)
      await issue(c, id)
      const LOOK = `select public.password_reset_look($1) r`
      expect(await ask(c, LOOK, [mark('the link')])).toBe(await emailOf(c, id))
      expect(await ask(c, LOOK, [mark('another')])).toBeNull()
      expect(await link(c)).toBe(id)
      expect(await link(c)).toBeNull()
      await issue(c, id)
      await c.query(
        `update public.password_reset_codes set link_until = now() - interval '1 second' where user_id=$1`,
        [id],
      )
      expect(await ask(c, LOOK, [mark('the link')])).toBeNull()
      expect(await link(c)).toBeNull()
    })
  })

  it('a new password signs everybody out and forgets every phone but this one', async () => {
    await withTx(async (c) => {
      const id = await plain(c)
      await knows(c, id, PHONE)
      await knows(c, id, mark('the thief'))
      await c.query(
        `insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), $1, now(), now())`,
        [id],
      )
      await svc(c, () => c.query(`select public.door_new_password($1,$2,'New phone')`, [id, OTHER]))
      const known = await c.query(`select device from app_private.known_devices where user_id=$1`, [
        id,
      ])
      expect(known.rows).toEqual([{ device: OTHER }])
      expect((await c.query(`select 1 from auth.sessions where user_id=$1`, [id])).rowCount).toBe(0)
    })
  })
})

describe('my phones and computers', () => {
  it('a person sees and forgets their own, never those of others', async () => {
    await withTx(async (c) => {
      const [me, other] = [await plain(c), await plain(c)]
      await knows(c, me, PHONE)
      await knows(c, me, OTHER)
      await knows(c, other, mark('not mine'))
      const list = (await callJson(c, AAL2(me), `select public.my_devices($1) r`, [PHONE])) as {
        this: boolean
      }[]
      expect(list.map((d) => d.this)).toEqual([true, false])
      expect(JSON.stringify(list)).not.toMatch(/[0-9a-f]{64}/) // the fingerprints stay inside
      await callJson(c, AAL2(me), `select public.sign_out_others($1) r`, [PHONE])
      const left = await c.query(
        `select user_id, device from app_private.known_devices where user_id = any($1::uuid[])`,
        [[me, other]],
      )
      expect(left.rows).toHaveLength(2)
      expect((await callFails(c, null, `select public.my_devices(null) r`)).code).toBe(PRIV_DENIED)
    })
  })

  it('an account has at most twenty; the one that was away longest goes first', async () => {
    await withTx(async (c) => {
      const id = await plain(c)
      for (let i = 0; i < 20; i++) {
        await knows(c, id, mark(`phone ${i}`))
        await c.query(
          `update app_private.known_devices set last_at = now() - make_interval(days => $3) where user_id=$1 and device=$2`,
          [id, mark(`phone ${i}`), i + 1],
        )
      }
      await c.query(`select app_private.device_add($1,$2,'The twenty-first')`, [id, OTHER])
      const left = await c.query(`select device from app_private.known_devices where user_id=$1`, [
        id,
      ])
      expect(left.rows).toHaveLength(20)
      expect(left.rows.map((r) => r.device)).toContain(OTHER)
      expect(left.rows.map((r) => r.device)).not.toContain(mark('phone 19'))
    })
  })

  it('a member of the team on a new phone is reported', async () => {
    await withTx(async (c) => {
      const [boss, second] = [await createUser(c, 'boss'), await createUser(c, 'second')]
      for (const id of [boss, second]) await giveRole(c, id, 'platform_admin')
      const REMEMBER = `select public.door_remember($1,$2,'Chrome on Windows') r`
      expect(await ask(c, REMEMBER, [second, PHONE])).toBe(true)
      expect(await ask(c, REMEMBER, [second, PHONE])).toBe(false)
      const found = await c.query(
        `select level, times from app_private.guard_incidents where kind='team_new_phone' and subject=$1`,
        [second],
      )
      expect(found.rows).toEqual([{ level: 'warning', times: 1 }])
    })
  })
})

describe('the team’s authenticator code gets old', () => {
  /** Somebody whose last code was typed `minutes` ago. */
  const aged = async <T>(c: PoolClient, id: string, minutes: number, fn: () => Promise<T>) =>
    as(c, AAL2(id), async () => {
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify(claimsOf(AAL2(id), minutes)),
      ])
      return fn()
    })
  const team = async (c: PoolClient, role = 'platform_admin') => {
    const id = await createUser(c, 'team')
    await removeCustomerRole(c, id)
    await giveRole(c, id, role)
    return id
  }

  it('after half an hour money, roles and settings ask for a fresh one', async () => {
    await withTx(async (c) => {
      const boss = await team(c)
      const cust = await plain(c)
      const v = await mkVendor(c, { owner: await plain(c, 'owner') })
      const NOTHING = '00000000-0000-0000-0000-000000000000'
      const calls: [string, unknown[]][] = [
        [`select public.set_platform_setting('ordering_open','true'::jsonb,'Just a test')`, []],
        [`select public.grant_role($1,'support_agent')`, [cust]],
        [`select public.revoke_role($1,'customer')`, [cust]],
        [`select public.admin_set_user_suspended($1,false,'Just a test')`, [cust]],
        [`select public.admin_set_user_suspended($1,true,'Just a test')`, [await team(c)]],
        [`select public.admin_give_credit($1,100000,'Just a test')`, [cust]],
        [`select public.admin_set_vendor_commission($1,500,'Just a test')`, [v.id]],
        [`select public.admin_unlock_vendor_bank($1,'Just a test')`, [v.id]],
        [`select public.admin_erase_account($1,'Just a test',null)`, [cust]],
        [`select public.guard_lift_hold($1)`, [NOTHING]],
        [`select public.guard_lift_block($1)`, [NOTHING]],
        [`select public.guard_start('payouts')`, []],
        [`select public.guard_accept_rules()`, []],
      ]
      for (const [sql, params] of calls)
        expect((await aged(c, boss, 31, () => failure(c, sql, params))).message, sql).toBe(
          'code_again',
        )
      // looking is still fine, and so is closing a customer's account in a hurry
      await aged(c, boss, 31, () => c.query(`select public.guard_overview()`))
      await aged(c, boss, 31, () =>
        c.query(`select public.admin_set_user_suspended($1,true,'Just a test')`, [cust]),
      )
      // with a fresh code the work goes on
      await aged(c, boss, 29, () =>
        c.query(`select public.set_platform_setting('ordering_open','true'::jsonb,'Just a test')`),
      )
    })
  })

  it('after twelve hours nothing works any more, not even looking', async () => {
    await withTx(async (c) => {
      for (const role of ['platform_admin', 'finance_admin', 'support_agent']) {
        const id = await team(c, role)
        const may = (minutes: number) =>
          aged(
            c,
            id,
            minutes,
            async () => (await c.query(`select app_private.is_aal2() r`)).rows[0].r as boolean,
          )
        expect(await may(11 * 60)).toBe(true)
        expect(await may(12 * 60 + 1)).toBe(false)
      }
      const boss = await team(c)
      expect(
        (await aged(c, boss, 13 * 60, () => failure(c, `select public.admin_overview()`))).code,
      ).toBe(PRIV_DENIED)
      const seen = await aged(
        c,
        boss,
        13 * 60,
        async () => (await c.query(`select id from public.orders`)).rowCount,
      )
      expect(seen).toBe(0)
    })
  })

  it('a login that says "second step done" without saying when is not enough', async () => {
    await withTx(async (c) => {
      const boss = await team(c)
      const says = (amr: unknown) =>
        as(c, AAL2(boss), async () => {
          await c.query(`select set_config('request.jwt.claims', $1, true)`, [
            JSON.stringify({ sub: boss, role: 'authenticated', aal: 'aal2', amr }),
          ])
          return (await c.query(`select app_private.is_aal2() r`)).rows[0].r as boolean
        })
      const now = Math.floor(Date.now() / 1000)
      expect(await says(undefined)).toBe(false)
      expect(await says('totp')).toBe(false)
      expect(await says([{ method: 'password', timestamp: now }])).toBe(false)
      expect(await says([{ method: 'totp', timestamp: 'now' }])).toBe(false)
      expect(await says([{ method: 'totp', timestamp: now }])).toBe(true)
    })
  })
})

describe('the account money is paid into', () => {
  const cipher = `v1.k1.${'A'.repeat(16)}.${'B'.repeat(40)}`
  const SAVE = `select public.vendor_save_bank($1,'057','Zenith Bank',$2,$3,'Ada Stores') r`
  const save = (c: PoolClient, owner: string, vendor: string, last4: string) =>
    callJson(c, AAL2(owner), SAVE, [vendor, cipher, last4]) as Promise<{ ready_at: string | null }>

  it('a changed one waits, its owner is told, and typing the old one again changes nothing', async () => {
    await withTx(async (c) => {
      const owner = await createUser(c, 'owner')
      const v = await mkVendor(c, { owner })
      expect((await save(c, owner, v.id, '6789')).ready_at).toBeNull()
      expect(await notesOf(c, owner)).toHaveLength(0)
      expect((await save(c, owner, v.id, '6789')).ready_at).toBeNull()
      expect((await save(c, owner, v.id, '4321')).ready_at).not.toBeNull()
      expect((await notesOf(c, owner)).map((n) => [n.kind, n.title])).toEqual([
        ['safety', 'Your bank account on Creed was changed'],
      ])
      await setSetting(c, 'bank_change_wait_hours', 0)
      expect((await save(c, owner, v.id, '1111')).ready_at).toBeNull()
    })
  })

  it('even the first one waits when the password or the phone is new', async () => {
    await withTx(async (c) => {
      const [a, b, fine] = [
        await createUser(c, 'owner'),
        await createUser(c, 'owner'),
        await createUser(c, 'owner'),
      ]
      const shops = [
        await mkVendor(c, { owner: a }),
        await mkVendor(c, { owner: b }),
        await mkVendor(c, { owner: fine }),
      ]
      await svc(c, () => c.query(`select public.door_new_password($1,$2,'New')`, [a, OTHER]))
      await knows(c, b, PHONE, 30)
      await knows(c, b, OTHER, 1)
      await knows(c, fine, PHONE, 1) // a new account has only new phones: nothing odd about that
      expect((await save(c, a, shops[0]!.id, '6789')).ready_at).not.toBeNull()
      expect((await save(c, b, shops[1]!.id, '6789')).ready_at).not.toBeNull()
      expect((await save(c, fine, shops[2]!.id, '6789')).ready_at).toBeNull()
      const told = await c.query(
        `select level, story from app_private.guard_incidents where kind='bank_changed' and subject = any($1::text[]) order by story`,
        [[a, b]],
      )
      expect(told.rows.map((r) => r.level)).toEqual(['warning', 'warning'])
      expect(told.rows.map((r) => r.story).join(' ')).toMatch(
        /new phone signed in.*password was changed|password was changed.*new phone signed in/,
      )
    })
  })
})

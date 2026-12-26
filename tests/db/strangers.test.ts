import { afterAll, describe, expect, it } from 'vitest'
import { AAL2, createUser, pool, withTx } from './helpers'
import { callFails, callJson, staff } from './refund-helpers'
import {
  SECRETS,
  burglar,
  calls,
  openFunctions,
  openTables,
  secretsIn,
  sqlFor,
  strangers,
  town,
} from './burglar-town'

afterAll(async () => {
  await pool.end()
})

/**
 * Burglars. People who have nothing to do with a customer, a shop and a rider try every function the database offers, with the real
 * ids of these three in every box, and read every table they can reach. Nothing private may come out and nothing may change.
 * A new function is tried by itself; when one of these tests fails after adding it, the function forgets to ask who is calling.
 */
describe('strangers', () => {
  // Rows of their own that do not carry their name: the lines of their own cart, the hours of the shop they have just applied for.
  const THEIRS = ['cart_items', 'store_hours', 'vendor_categories']

  it('get nothing out and change nothing, whatever they put into whichever function', async () => {
    await withTx(async (c) => {
      const v = await town(c)
      const people = await strangers(c)
      const attempt = await burglar(c)
      const loot: string[] = []
      const reached = new Set<string>()
      let tries = 0
      const functions = await openFunctions(c)
      for (const f of functions)
        for (const params of calls(v, f))
          for (const [name, { who, own }] of Object.entries(people)) {
            if (!who && !f.anon) continue
            const r = await attempt(who, sqlFor(f), params)
            tries++
            if (r.ok) reached.add(f.name)
            for (const s of secretsIn(r.text)) loot.push(`${name} learned from ${f.name}: ${s}`)
            for (const w of r.wrote)
              if (
                !THEIRS.includes(w.table) &&
                // whoever asks to open a shop is announced to Creed's team: that one line is meant
                !(w.table === 'notifications' && w.row.includes('shop-applied:')) &&
                !own.some((id) => w.row.includes(id))
              )
                loot.push(`${name} changed with ${f.name}: ${w.table}`)
            for (const t of r.deleted) loot.push(`${name} deleted with ${f.name}: ${t}`)
          }
      expect([...new Set(loot)]).toEqual([])
      expect(tries).toBeGreaterThan(4_000)

      // The same calls do work for the people who may make them, or this test would prove nothing.
      const right = [
        v.people.cust,
        v.people.owner,
        v.people.rider,
        v.people.asked,
        await staff(c, 'platform_admin'),
      ]
      for (const f of functions)
        for (const params of calls(v, f))
          for (const id of right)
            if (!reached.has(f.name) && (await attempt(AAL2(id), sqlFor(f), params)).ok)
              reached.add(f.name)
      expect(functions.map((f) => f.name).filter((n) => !reached.has(n))).toEqual([
        'delivery_photo_save', // needs an order at the right moment: shop-delivers.test.ts
        'product_kind_photo_set', // needs an item that comes in kinds: kinds.test.ts
        'product_set_size', // takes only the three sizes: items are sized in the browser stories
        'vendor_assign_rider', // needs a shop with its own riders: shop-riders.test.ts
        'vendor_deliver_myself', // needs a packed order of a shop that delivers itself: shop-delivers.test.ts
        'vendor_set_delivery_rider', // needs a rider in that shop's team: shop-delivers.test.ts
      ])
    })
  }, 90_000)

  it('read nothing private in any table', async () => {
    await withTx(async (c) => {
      await town(c)
      const people = await strangers(c)
      const attempt = await burglar(c)
      const loot: string[] = []
      for (const { table, columns } of await openTables(c))
        for (const [name, { who }] of Object.entries(people)) {
          const r = await attempt(
            who,
            `select concat_ws('|', ${columns.join(', ')}) as r from ${table}`,
          )
          for (const s of secretsIn(r.text)) loot.push(`${name} read in ${table}: ${s}`)
        }
      expect(loot).toEqual([])
    })
  })
})

describe('the people around an order', () => {
  it('the customer learns who brings it, as long as it is on the way', async () => {
    await withTx(async (c) => {
      const v = await town(c)
      const ask = (who: string, order: string) =>
        callJson(c, AAL2(who), `select public.order_rider($1) r`, [order])
      const { cust, owner, helper, rider } = v.people
      for (const o of [v.orders.taken, v.orders.collected, v.orders.onRoad, v.orders.atDoor])
        expect(await ask(cust, o)).toEqual({
          name: expect.not.stringContaining(' '),
          vehicle: 'motorcycle',
          plate: expect.stringContaining(SECRETS['plate of the rider']),
        })
      // not before a rider took it, not after it was brought, and never to anybody else
      for (const o of [v.orders.paid, v.orders.waiting, v.orders.done])
        expect(await ask(cust, o)).toBeNull()
      for (const who of [owner, helper, rider, await createUser(c, 'passer-by')])
        expect(
          await callFails(c, AAL2(who), `select public.order_rider($1) r`, [v.orders.onRoad]),
        ).toMatchObject({ code: '42501' })
    })
  })

  it('the rider knows where the customer lives only during the trip', async () => {
    await withTx(async (c) => {
      const v = await town(c)
      const trip = async (order: string) =>
        (
          await c.query(
            `select id from public.delivery_assignments where order_id=$1 order by assignment_no desc limit 1`,
            [order],
          )
        ).rows[0].id as string
      const sees = async (order: string) => [
        await callJson(c, AAL2(v.people.rider), `select public.order_destination($1) r`, [order]),
        await callJson(c, AAL2(v.people.rider), `select public.rider_customer_contact($1) r`, [
          await trip(order),
        ]),
      ]
      const [place, contact] = await sees(v.orders.onRoad)
      expect(place.street).toContain(SECRETS['address of the customer'])
      expect(contact.name).toContain(SECRETS['name of the customer'])
      expect(await sees(v.orders.done)).toEqual([null, null])
    })
  })

  it('only the owner of a shop sees where its money goes', async () => {
    await withTx(async (c) => {
      const v = await town(c)
      const bank = (who: string) =>
        callJson(c, AAL2(who), `select public.my_vendor_bank($1) r`, [v.vendor])
      expect(await bank(v.people.owner)).toMatchObject({ set: true, bank_name: expect.any(String) })
      expect(await bank(v.people.helper)).toEqual({ set: true })
    })
  })

  it('see of each other what is written here, and no more', async () => {
    await withTx(async (c) => {
      const v = await town(c)
      const attempt = await burglar(c)
      const people = {
        customer: v.people.cust,
        'owner of the shop': v.people.owner,
        'helper in the shop': v.people.helper,
        rider: v.people.rider,
        'support agent': await staff(c, 'support_agent'),
        'finance admin': await staff(c, 'finance_admin'),
        'platform admin': await staff(c, 'platform_admin'),
      }
      const seen: Record<string, Set<string>> = {}
      const functions = (await openFunctions(c)).filter((f) => f.tells)
      const tables = await openTables(c)
      for (const [name, id] of Object.entries(people)) {
        const set = (seen[name] = new Set())
        for (const f of functions)
          for (const params of calls(v, f)) {
            const r = await attempt(AAL2(id), sqlFor(f), params)
            for (const s of secretsIn(r.text)) set.add(s)
          }
        for (const { table, columns } of tables) {
          const r = await attempt(
            AAL2(id),
            `select concat_ws('|', ${columns.join(', ')}) as r from ${table}`,
          )
          for (const s of secretsIn(r.text)) set.add(s)
        }
      }
      expect(Object.fromEntries(Object.entries(seen).map(([k, set]) => [k, [...set].sort()])))
        .toMatchInlineSnapshot(`
          {
            "customer": [
              "address of the customer",
              "credit note",
              "decision of the team",
              "encrypted phone",
              "message in the bell",
              "name of the customer",
              "name of the rider",
              "name on the signature",
              "note for the rider",
              "payment reference",
              "phone of the rider",
              "phone of the shop",
              "phone somebody signs in from",
              "place of the rider",
              "plate of the rider",
              "reason a shop said no",
              "reason of a refund",
              "reason of a return",
              "report to support",
              "signature",
            ],
            "finance admin": [
              "bank account of the rider",
              "bank account of the shop",
              "email address",
              "encrypted phone",
              "money held back",
              "name of the customer",
              "name of the rider",
              "name on the signature",
              "payment reference",
              "payout note",
              "phone of an applicant",
              "phone of the rider",
              "phone of the shop",
              "plate of the rider",
              "reason a shop said no",
              "reason of a refund",
              "reason of a return",
            ],
            "helper in the shop": [
              "decision of the team",
              "encrypted phone",
              "name of the customer",
              "name of the rider",
              "payout note",
              "phone of the rider",
              "phone of the shop",
              "place of the rider",
              "plate of the rider",
              "promo code of the shop",
              "reason a shop said no",
              "reason of a return",
              "shop number of a shop that asks for money first",
            ],
            "owner of the shop": [
              "bank account of the shop",
              "code for a new rider of the shop",
              "complaint about a review",
              "decision of the team",
              "email address",
              "encrypted phone",
              "message in the bell",
              "name of the customer",
              "name of the rider",
              "payout note",
              "phone of the rider",
              "phone of the shop",
              "phone somebody signs in from",
              "place of the rider",
              "plate of the rider",
              "promo code of the shop",
              "reason a shop said no",
              "reason of a return",
              "shop number of a shop that asks for money first",
            ],
            "platform admin": [
              "address of the customer",
              "bank account of the rider",
              "bank account of the shop",
              "complaint about a review",
              "credit note",
              "decision of the team",
              "email address",
              "encrypted phone",
              "finding of the guard",
              "internal note of the team",
              "invitation to open a shop",
              "letter to Creed",
              "message in the bell",
              "money held back",
              "name of the customer",
              "name of the rider",
              "name on the signature",
              "note for the rider",
              "payment reference",
              "payout note",
              "phone of an applicant",
              "phone of the rider",
              "phone of the shop",
              "phone somebody signs in from",
              "plate of the rider",
              "problem a rider reported",
              "reason a shop said no",
              "reason of a refund",
              "reason of a return",
              "report to support",
              "request about data",
              "shop number of a shop that asks for money first",
              "signature",
            ],
            "rider": [
              "address of the customer",
              "bank account of the rider",
              "encrypted phone",
              "message in the bell",
              "name of the customer",
              "name of the rider",
              "note for the rider",
              "payout note",
              "phone of the rider",
              "phone of the shop",
              "phone somebody signs in from",
              "place of the customer",
              "place of the rider",
              "plate of the rider",
              "problem a rider reported",
            ],
            "support agent": [
              "address of the customer",
              "complaint about a review",
              "decision of the team",
              "email address",
              "encrypted phone",
              "internal note of the team",
              "letter to Creed",
              "name of the customer",
              "name of the rider",
              "name on the signature",
              "note for the rider",
              "phone of an applicant",
              "phone of the rider",
              "phone of the shop",
              "plate of the rider",
              "problem a rider reported",
              "reason a shop said no",
              "reason of a refund",
              "reason of a return",
              "report to support",
              "shop number of a shop that asks for money first",
              "signature",
            ],
          }
        `)
    })
  }, 90_000)
})

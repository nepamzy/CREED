// Local stand-in for Paystack TEST mode (no network, no real money). Mirrors only the pieces the app uses:
//   POST /transaction/initialize   GET /transaction/verify/:reference   and a checkout page with
//   "Simulate successful payment" / "Simulate failed payment" which first POSTs a SIGNED webhook to the app
//   (HMAC-SHA512 of the raw body with the secret), then redirects the browser to the callback URL.
// Usage: PAYSTACK_SECRET_KEY=sk_test_... APP_WEBHOOK_URL=http://127.0.0.1:3000/api/webhooks/paystack node scripts/fake-paystack.mjs
import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'

const PORT = Number(process.env.FAKE_PAYSTACK_PORT ?? 3002)
const SECRET = process.env.PAYSTACK_SECRET_KEY ?? 'sk_test_local_fake_key_for_dev'
const HOOK = process.env.APP_WEBHOOK_URL ?? 'http://127.0.0.1:3000/api/webhooks/paystack'
const txns = new Map()
const refunds = new Map()
const refused = new Set()
let seq = 4000 + Math.floor(Math.random() * 900000000)

const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}
const readBody = (req) =>
  new Promise((resolve) => {
    let b = ''
    req.on('data', (c) => (b += c))
    req.on('end', () => resolve(b))
  })
const sign = (raw) => createHmac('sha512', SECRET).update(raw).digest('hex')
const authorised = (req) => req.headers.authorization === `Bearer ${SECRET}`

async function sendWebhook(t, event, overrides = {}) {
  const body = JSON.stringify({
    event,
    data: {
      id: t.id,
      reference: t.reference,
      amount: t.amount,
      currency: t.currency,
      status: event === 'charge.success' ? 'success' : 'failed',
      channel: 'card',
      ...overrides,
    },
  })
  await fetch(HOOK, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-paystack-signature': sign(body) },
    body,
  })
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`)
  try {
    if (req.method === 'POST' && url.pathname === '/transaction/initialize') {
      if (!authorised(req)) return json(res, 401, { status: false, message: 'Invalid key' })
      const b = JSON.parse(await readBody(req))
      // for a buyer of this name Paystack does not know Creed's key any more
      if (/^stranded-/.test(b.email ?? ''))
        return json(res, 401, { status: false, message: 'Invalid key' })
      const t = {
        id: ++seq,
        reference: b.reference,
        amount: b.amount,
        currency: b.currency ?? 'NGN',
        callback: b.callback_url,
        state: 'pending',
        access_code: `ac_${seq}`,
      }
      txns.set(t.reference, t)
      return json(res, 200, {
        status: true,
        message: 'Authorization URL created',
        data: {
          authorization_url: `http://127.0.0.1:${PORT}/checkout/${encodeURIComponent(t.reference)}`,
          access_code: t.access_code,
          reference: t.reference,
        },
      })
    }
    // It names every spot the same, so a story can tell that the words came from the map.
    if (req.method === 'GET' && url.pathname === '/roads/photon/v1/reverse') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(
        JSON.stringify({
          features: [{ properties: { street: 'Stand-in Close', housenumber: '7' } }],
        }),
      )
    }
    // The same program also plays the map service (openrouteservice): two ways around a block, 1.3 times the straight line, 30 km an hour.
    const road = /^\/roads\/v2\/directions\/(driving-car|foot-walking)\/geojson$/.exec(url.pathname)
    if (req.method === 'POST' && road) {
      const b = JSON.parse(await readBody(req))
      const [[x1, y1], [x2, y2]] = b.coordinates
      const rad = Math.PI / 180
      const h =
        Math.sin(((y2 - y1) * rad) / 2) ** 2 +
        Math.cos(y1 * rad) * Math.cos(y2 * rad) * Math.sin(((x2 - x1) * rad) / 2) ** 2
      const distance = 2 * 6371000 * Math.asin(Math.sqrt(h)) * 1.3
      const way = (corner, longer) => ({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: [[x1, y1], corner, [x2, y2]] },
        properties: {
          summary: {
            distance: distance * longer,
            duration: (distance * longer) / (road[1] === 'driving-car' ? 8.3 : 1.35),
          },
        },
      })
      const ways = [way([x1, y2], 1)]
      if (b.alternative_routes) ways.push(way([x2, y1], 1.2))
      return json(res, 200, { type: 'FeatureCollection', features: ways })
    }
    const v = /^\/transaction\/verify\/(.+)$/.exec(url.pathname)
    if (req.method === 'GET' && v) {
      if (!authorised(req)) return json(res, 401, { status: false, message: 'Invalid key' })
      const t = txns.get(decodeURIComponent(v[1]))
      if (!t) return json(res, 404, { status: false, message: 'Transaction reference not found' })
      return json(res, 200, {
        status: true,
        message: 'Verification successful',
        data: {
          id: t.id,
          reference: t.reference,
          status: t.state === 'success' ? 'success' : t.state === 'failed' ? 'failed' : 'abandoned',
          amount: t.amount,
          currency: t.currency,
        },
      })
    }
    const c = /^\/checkout\/(.+)$/.exec(url.pathname)
    if (c) {
      const t = txns.get(decodeURIComponent(c[1]))
      if (!t) {
        res.writeHead(404)
        return res.end('unknown reference')
      }
      if (req.method === 'POST') {
        const outcome = new URLSearchParams(await readBody(req)).get('outcome')
        // `quiet`: the money is there, and nobody calls Creed about it. `slow`: a bank transfer that arrives later
        if (outcome === 'slow') t.state = 'pending'
        else t.state = outcome === 'failed' ? 'failed' : 'success'
        if (outcome === 'success' || outcome === 'failed')
          await sendWebhook(t, outcome === 'success' ? 'charge.success' : 'charge.failed')
        res.writeHead(303, {
          location: `${t.callback}?reference=${encodeURIComponent(t.reference)}&trxref=${encodeURIComponent(t.reference)}`,
        })
        return res.end()
      }
      res.writeHead(200, { 'content-type': 'text/html' })
      return res.end(
        `<!doctype html><html lang="en"><meta charset="utf-8"><title>Fake Paystack checkout</title><body style="font-family:sans-serif;padding:24px"><h1>Fake Paystack (test)</h1><p>Reference ${t.reference}</p><p>Amount NGN ${(t.amount / 100).toFixed(2)}</p><form method="post"><button name="outcome" value="success">Simulate successful payment</button> <button name="outcome" value="failed">Simulate failed payment</button> <button name="outcome" value="quiet">Pay without a call to Creed</button> <button name="outcome" value="slow">Send a slow bank transfer</button></form></body></html>`,
      )
    }
    // ---- refunds. FAKE_REFUND_MODE: processed (default) | pending | failed | rejected
    if (req.method === 'POST' && url.pathname === '/refund') {
      if (!authorised(req)) return json(res, 401, { status: false, message: 'Invalid key' })
      const b = JSON.parse(await readBody(req))
      // test rules: an amount that ends in 666 naira is refused the first time, and one that ends in 777 waits for the customer's account
      const end = Math.floor(b.amount / 100) % 1000
      if (end === 666 && !refused.has(b.transaction)) {
        refused.add(b.transaction)
        return json(res, 400, { status: false, message: 'Your balance is not enough' })
      }
      // one that ends in 888 never gets an answer
      if (end === 888) return json(res, 503, { status: false, message: 'Try again later' })
      if ([...refunds.values()].some((r) => r.reference && r.reference === b.reference))
        return json(res, 409, {
          status: false,
          message: `A refund with reference ${b.reference} already exists`,
        })
      const mode = end === 777 ? 'needs-attention' : (process.env.FAKE_REFUND_MODE ?? 'processed')
      if (mode === 'rejected' || (!txns.has(b.transaction) && !b.transaction))
        return json(res, 400, {
          status: false,
          message: 'Transaction has already been fully reversed',
        })
      const id = ++seq
      refunds.set(String(id), {
        id,
        reference: b.reference,
        transaction: b.transaction,
        amount: b.amount,
        status: mode,
      })
      return json(res, 200, {
        status: true,
        message: 'Refund has been queued for processing',
        data: {
          id,
          status: mode === 'processed' ? 'processed' : mode,
          amount: b.amount,
          transaction: { reference: b.transaction },
        },
      })
    }
    if (req.method === 'GET' && url.pathname === '/refund') {
      if (!authorised(req)) return json(res, 401, { status: false, message: 'Invalid key' })
      const data = [...refunds.values()].filter(
        (r) => r.reference === url.searchParams.get('reference'),
      )
      return json(res, 200, { status: true, message: 'Refunds retrieved', data })
    }
    if (req.method === 'GET' && url.pathname.startsWith('/refund/')) {
      if (!authorised(req)) return json(res, 401, { status: false, message: 'Invalid key' })
      const r = refunds.get(url.pathname.split('/')[2])
      if (!r) return json(res, 404, { status: false, message: 'Refund not found' })
      const still = r.status === 'needs-attention' ? r.status : 'processed'
      return json(res, 200, { status: true, data: { id: r.id, status: still } })
    }
    if (req.method === 'GET' && url.pathname === '/bank') {
      if (!authorised(req)) return json(res, 401, { status: false, message: 'Invalid key' })
      return json(res, 200, {
        status: true,
        data: [
          { name: 'Access Bank', code: '044', active: true },
          { name: 'Guaranty Trust Bank', code: '058', active: true },
          { name: 'Zenith Bank', code: '057', active: true },
        ],
      })
    }
    if (req.method === 'GET' && url.pathname === '/bank/resolve') {
      if (!authorised(req)) return json(res, 401, { status: false, message: 'Invalid key' })
      const number = url.searchParams.get('account_number') ?? ''
      // test rule: numbers ending 0000 do not exist; everything else resolves to a fixed test name
      if (!/^[0-9]{10}$/.test(number) || number.endsWith('0000'))
        return json(res, 422, { status: false, message: 'Could not resolve account name' })
      return json(res, 200, {
        status: true,
        data: { account_number: number, account_name: 'Ada Obi Test Kitchen' },
      })
    }
    if (url.pathname === '/health') return json(res, 200, { ok: true })
    // test hooks: replay / tamper (used by e2e only)
    if (req.method === 'POST' && url.pathname === '/__replay') {
      const { reference, event, amount } = JSON.parse(await readBody(req))
      const t = txns.get(reference)
      if (!t) return json(res, 404, { ok: false })
      await sendWebhook(t, event ?? 'charge.success', amount ? { amount } : {})
      return json(res, 200, { ok: true })
    }
    res.writeHead(404)
    res.end('not found')
  } catch (e) {
    json(res, 500, { status: false, message: String(e) })
  }
}).listen(PORT, '127.0.0.1', () => console.log(`fake paystack listening on ${PORT}`))

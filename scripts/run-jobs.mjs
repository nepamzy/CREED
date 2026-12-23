#!/usr/bin/env node
// Runs the jobs of a LOCAL app by hand, the way the timer in the database and the daily call of the hosting do it online.
//
//   node scripts/run-jobs.mjs once            run everything that is due, then say whether all is well (exit 1 if not)
//   node scripts/run-jobs.mjs loop [seconds]  again and again until stopped (every 60 seconds unless you say otherwise)
//   node scripts/run-jobs.mjs check           only say whether all is well
import { readFileSync } from 'node:fs'

const BASE = process.env.JOBS_BASE_URL ?? 'http://127.0.0.1:3000'
if (
  !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE) &&
  process.env.JOBS_ALLOW_REMOTE !== 'yes'
) {
  console.error(
    `refusing to call ${BASE}: this is for the local app (JOBS_ALLOW_REMOTE=yes if you mean it)`,
  )
  process.exit(2)
}
function secret() {
  if (process.env.JOBS_SECRET) return process.env.JOBS_SECRET
  try {
    const m = readFileSync('.env.local', 'utf8').match(/^JOBS_SECRET=(.+)$/m)
    if (m) return m[1].trim()
  } catch {}
  console.error('JOBS_SECRET is not set')
  process.exit(2)
}
const headers = { authorization: `Bearer ${secret()}` }
async function call(path, method) {
  try {
    const res = await fetch(`${BASE}/api/jobs/${path}`, {
      method,
      headers,
      signal: AbortSignal.timeout(60_000),
    })
    return { status: res.status, ok: res.ok, ...(await res.json().catch(() => ({}))) }
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e).slice(0, 120) }
  }
}
const say = (o) => console.log(JSON.stringify({ at: new Date().toISOString(), ...o }))

const mode = process.argv[2] ?? 'once'
if (mode === 'check' || mode === 'once') {
  const run = mode === 'once' ? await call('run-all', 'POST') : { ok: true }
  if (mode === 'once') say({ jobs: run })
  const health = await call('health', 'GET')
  say({ health })
  process.exit(run.ok && health.ok ? 0 : 1)
} else if (mode === 'loop') {
  for (;;) {
    say({ jobs: await call('run-all', 'POST') })
    await new Promise((r) => setTimeout(r, Number(process.argv[3] ?? 60) * 1000))
  }
} else {
  console.error('usage: run-jobs.mjs once | loop [seconds] | check')
  process.exit(2)
}

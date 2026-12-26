// Fails when something secret is committed, was ever committed, or is shipped to browsers.
//   pnpm check:secrets              the tracked files and the client bundle (.next/static)
//   pnpm check:secrets --history    also every line that was ever committed, on every branch that is here
//   node scripts/check-secrets.mjs --staged    only what the next commit adds (.githooks/pre-commit runs this)
// It looks for the shapes of keys, for the exact values in .env.local, for settings of the server with a value, and for files that
// only ever hold secrets. A key that was committed is burnt: make a new one where it came from, taking the line out again is not enough.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

/** Settings that everybody may know. Every other one with a value of 12 characters or more is treated as secret. */
const PUBLIC =
  /^(SITE_URL|APP_ENV|SUPABASE_URL|SUPABASE_PUBLISHABLE_KEY|BANK_DATA_KEY_ID|MAIL_\w+|ADMIN_ALERT_\w+|SUPPORT_\w+|WHATSAPP_CHANNEL_URL|VAPID_PUBLIC_KEY|GOOGLE_TAG_ID|BREVO_API_URL|PAYSTACK_BASE_URL|ROADS_BASE_URL)$/
/** Settings of the server whose value never belongs into a file here. */
const OURS =
  'SUPABASE_SERVICE_ROLE_KEY|SUPABASE_DOOR_KEY|SUPABASE_ACCESS_TOKEN|SUPABASE_DB_PASSWORD|PAYSTACK_SECRET_KEY|PAYSTACK_WEBHOOK_SECRET|JOBS_SECRET|CRON_SECRET|PICKUP_CODE_SECRET|BANK_DATA_KEYS|BREVO_API_KEY|VAPID_PRIVATE_KEY|ARCGIS_API_KEY|OPENROUTESERVICE_API_KEY|VERCEL_TOKEN'

/** Random enough to be a real one, unlike the made-up ones in tests and examples. */
const real = (v) =>
  /^[0-9a-f]{32,}$/i.test(v) ||
  (/[a-z]/.test(v) &&
    /[A-Z]/.test(v) &&
    /\d/.test(v) &&
    !/replace|example|local|fake|unit|test/i.test(v))

/** Where a pattern has a group, that part must look real too. */
const PATTERNS = [
  [/\bsb_secret_[A-Za-z0-9_-]{10,}/, 'Supabase secret key'],
  [/\bsbp_[A-Za-z0-9_]{20,}/, 'Supabase access token'],
  [/\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/, 'JWT-shaped token'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
  [/\b[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/, 'Paystack secret key'],
  [/\bwhsec_([A-Za-z0-9+/=_-]{16,})/, 'webhook secret'],
  [/\bx(?:keysib|smtpsib)-([0-9a-f]{32,})/, 'Brevo key'],
  [/\bvc[piark]_[A-Za-z0-9]{20,}/, 'Vercel token'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/, 'GitHub token'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, 'AWS key'],
  [/\bAIza[0-9A-Za-z_-]{35}/, 'Google key'],
  [/\bsk-(?:ant|proj)-[A-Za-z0-9_-]{20,}/, 'AI key'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'Slack token'],
  [
    /\bpostgres(?:ql)?:\/\/[^\s:/@'"`]+:(?!postgres@|\$|<|\[|\*)[^\s@/'"`]{4,}@(?!127\.0\.0\.1|localhost)/,
    'database address with its password',
  ],
  [
    new RegExp(`\\b(?:${OURS})['"]?\\s*[=:]\\s*['"]?(?:\\w{1,20}:)?([A-Za-z0-9+/=_-]{20,})`, 'i'),
    'setting of the server with its value',
  ],
]
const SECRET_FILE =
  /(^|\/)(\.env(\.(?!example$)[^/]*)?|\.demo-login\.json|id_(rsa|ed25519|ecdsa)[^/]*|service-account[^/]*\.json|[^/]+\.(pem|key|p12|pfx|jks|keystore|dump|backup)|[^/]+\.sql\.(gz|zip))$/i
const NOT_TEXT = /\.(png|jpe?g|gif|ico|webp|avif|woff2?|wav|mp3|pdf|lock)$/i
const SKIP = (file) => NOT_TEXT.test(file) || file.endsWith('pnpm-lock.yaml')

/** The secret values this computer knows. They must not be anywhere, whatever they look like. */
const known = new Set()
const learn = (name, value) => {
  if (PUBLIC.test(name) || !value) return
  // "id:base64,id2:base64": each key is a secret of its own
  const parts =
    name === 'BANK_DATA_KEYS'
      ? value.split(',').map((p) => p.slice(p.indexOf(':') + 1).trim())
      : [value]
  for (const p of parts) if (p.length >= 12 && !/^postgres.*127\.0\.0\.1/.test(p)) known.add(p)
}
for (const file of ['.env.local', '.env'])
  if (existsSync(file))
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^([A-Z][A-Z0-9_]*)=(.+)$/)
      if (m) learn(m[1], m[2].trim().replace(/^(['"])(.*)\1$/, '$2'))
    }
for (const name of OURS.split('|')) learn(name, process.env[name])
// what make-env-local.sh writes for everybody's own computer is in the repository on purpose
const script = existsSync('scripts/make-env-local.sh')
  ? readFileSync('scripts/make-env-local.sh', 'utf8')
  : ''
for (const v of known) if (script.includes(`=${v}\n`)) known.delete(v)

/** What is wrong with this piece of text, in words. Never the value itself: this ends up in logs that others read. */
const wrong = (text) => [
  ...PATTERNS.filter(([re]) =>
    [...text.matchAll(new RegExp(re.source, `g${re.flags}`))].some(
      (m) => m[1] === undefined || real(m[1]),
    ),
  ).map(([, name]) => name),
  ...([...known].some((v) => text.includes(v)) ? ['a value from .env.local'] : []),
]
const findings = new Set()
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 })

/** Every added line of a diff, with the file (and the commit) it belongs to. */
async function lines(args) {
  let commit = ''
  let file = ''
  let count = 0
  const diff = spawn('git', args, { stdio: ['ignore', 'pipe', 'inherit'] })
  for await (const line of createInterface({ input: diff.stdout, crlfDelay: Infinity })) {
    if (line.startsWith('commit ')) commit = `${line.slice(7, 14)} `
    else if (line.startsWith('+++ ')) {
      file = line.slice(4).replace(/^b\//, '')
      if (SECRET_FILE.test(file)) findings.add(`${commit}${file}: a file that holds secrets`)
    } else if (line.startsWith('+') && !SKIP(file)) {
      count++
      for (const w of wrong(line.slice(1))) findings.add(`${commit}${file}: ${w}`)
    }
  }
  return count
}

const said = []
if (process.argv.includes('--staged')) {
  said.push(`${await lines(['diff', '--cached', '-U0', '--no-color', '--no-ext-diff'])} new lines`)
} else {
  const tracked = git('ls-files').split('\n').filter(Boolean)
  for (const f of tracked) {
    if (SECRET_FILE.test(f)) findings.add(`${f}: a file that holds secrets`)
    if (SKIP(f) || !existsSync(f)) continue
    for (const w of wrong(readFileSync(f, 'utf8'))) findings.add(`${f}: ${w}`)
  }
  said.push(`${tracked.length} tracked files`)

  const walk = (dir) =>
    readdirSync(dir).flatMap((e) => {
      const p = join(dir, e)
      return statSync(p).isDirectory() ? walk(p) : [p]
    })
  if (existsSync('.next/static')) {
    const bundle = walk('.next/static').filter((f) => /\.(js|css|html|json|map)$/.test(f))
    for (const f of bundle) {
      const text = readFileSync(f, 'utf8')
      for (const w of wrong(text)) findings.add(`client bundle ${f}: ${w}`)
      if (new RegExp(`\\b(${OURS})\\b`).test(text))
        findings.add(`client bundle ${f}: names a secret setting of the server`)
      if (f.endsWith('.map')) findings.add(`client bundle ${f}: the source code for everybody`)
    }
    said.push(`${bundle.length} files that browsers get`)
  } else console.log('note: no .next/static here; `pnpm build` first to look at that too')

  if (process.argv.includes('--history'))
    said.push(
      `${await lines(['log', '--all', '-p', '-U0', '-m', '--first-parent', '--no-color', '--no-ext-diff', '--format=commit %H'])} lines of history`,
    )
}
if (findings.size) {
  console.error(`SECRET SCAN FAILED:\n - ${[...findings].join('\n - ')}`)
  process.exit(1)
}
console.log(`secret scan ok (${said.join(', ')}; ${known.size} secret values looked for)`)

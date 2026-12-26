#!/usr/bin/env node
// Sets up Creed's database at Supabase and brings changes to it. Everything goes through Supabase's management interface over HTTPS, so the
// database's own port stays shut for the whole world: a stolen database password then opens nothing.
//
//   node scripts/online-db.mjs settings <project> https://your-address   sign-in, API and network settings
//   node scripts/online-db.mjs push     <project>                        runs the files of supabase/migrations that are not there yet
//   node scripts/online-db.mjs keys     <project> https://your-address   door key and timers, from SUPABASE_DOOR_KEY and JOBS_SECRET
//   node scripts/online-db.mjs check    <project> https://your-address   says what is not as it should be, changes nothing
//
// SUPABASE_ACCESS_TOKEN is your personal token (it starts with sbp_): supabase.com, Account preferences, Access Tokens. Give it a short
// life and delete it when you are done. It never goes into a file of this folder.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'

const API = process.env.SUPABASE_API_URL ?? 'https://api.supabase.com'
const [what, project, address] = process.argv.slice(2)
const site = address?.replace(/\/+$/, '')
const needsSite = what !== 'push'

function stop(text) {
  console.error(text)
  process.exit(1)
}
if (!['settings', 'push', 'keys', 'check'].includes(what) || !/^[a-z]{20}$/.test(project ?? ''))
  stop(
    'usage: node scripts/online-db.mjs settings|push|keys|check <project> [https://your-address]',
  )
if (needsSite && !/^https?:\/\/[^/\s]+$/.test(site ?? ''))
  stop('The address of the app is missing, for example https://creed.example')
// the token goes to Supabase and nowhere else
if (!/^(https:\/\/api\.supabase\.com|http:\/\/127\.0\.0\.1:\d+)$/.test(API))
  stop(`${API} is not Supabase`)

/** Supabase's gateway sometimes loses a request or its answer. So everything asked here can be asked twice without harm. */
async function ask(method, path, body, tries = 5) {
  const token = process.env.SUPABASE_ACCESS_TOKEN
  const res = await fetch(`${API}/v1/projects/${project}${path}`, {
    method,
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(300_000),
  }).catch((e) => ({ status: 0, text: async () => e.cause?.code ?? e.message }))
  const text = await res.text()
  if (res.ok) return text ? JSON.parse(text) : null
  if (tries > 1 && [0, 429, 502, 503, 504].includes(res.status)) {
    await new Promise((r) => setTimeout(r, 6_000))
    return ask(method, path, body, tries - 1)
  }
  let said = text
  try {
    said = JSON.parse(text).message ?? text
  } catch {}
  throw new Error(`${method} ${path}: ${res.status} ${String(said).slice(0, 500)}`)
}
const sql = (query, parameters) =>
  ask('POST', '/database/query', { query, ...(parameters && { parameters }) })
/** A new setting can restart the database. Waits until it answers again, for five minutes at most. */
async function awake() {
  for (let tries = 1; ; tries++)
    try {
      return await sql('select 1')
    } catch (e) {
      if (tries === 30 || /: 40[134] /.test(e.message)) throw e
      if (tries === 1) console.log('waiting for the database …')
      await new Promise((r) => setTimeout(r, 10_000))
    }
}

// ------------------------------------------------------------------------------------------------------------------ settings
/** Creed's server opens every account itself and counts wrong tries for each account. Supabase only sees our server's address. */
const AUTH = {
  site_url: site,
  uri_allow_list: '',
  disable_signup: true,
  external_email_enabled: true,
  external_phone_enabled: false,
  external_anonymous_users_enabled: false,
  security_manual_linking_enabled: false,
  mailer_autoconfirm: false,
  mailer_allow_unverified_email_sign_ins: false,
  mailer_secure_email_change_enabled: true,
  mailer_otp_length: 6,
  mailer_otp_exp: 3600,
  security_update_password_require_reauthentication: true,
  password_min_length: 8,
  password_required_characters: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ:0123456789',
  jwt_exp: 3600,
  refresh_token_rotation_enabled: true,
  security_refresh_token_reuse_interval: 10,
  mfa_max_enrolled_factors: 10,
  mfa_totp_enroll_enabled: true,
  mfa_totp_verify_enabled: true,
  mfa_phone_enroll_enabled: false,
  mfa_phone_verify_enabled: false,
  rate_limit_token_refresh: 10_000,
  rate_limit_otp: 1000,
  rate_limit_verify: 1000,
}
const REST = { db_schema: 'public', db_extra_search_path: 'public, extensions', max_rows: 1000 }
/** Two addresses that belong to nobody (RFC 5737, RFC 3849). A list with only them lets nobody in. */
const NOBODY = { dbAllowedCidrs: ['192.0.2.1/32'], dbAllowedCidrsV6: ['2001:db8::1/128'] }

async function settings() {
  await ask('PATCH', '/config/auth', AUTH)
  console.log('sign-in: set')
  try {
    await ask('PATCH', '/config/auth', {
      mailer_subjects_confirmation: 'Your Creed code: {{ .Token }}',
      mailer_templates_confirmation_content: readFileSync(
        'supabase/templates/confirmation.html',
        'utf8',
      ),
    })
  } catch (e) {
    if (!/: 400 .*template/i.test(e.message)) throw e
    console.log(
      'email: Supabase sends a link instead of a code, its free plan allows no other text. Connect Brevo before anybody signs up',
    )
  }
  await ask('PATCH', '/postgrest', REST)
  console.log('API: set')
  // a session signed with a key pair is checked by the app itself, without asking Supabase each time
  const { keys } = await ask('GET', '/config/auth/signing-keys')
  if (!keys.some((k) => k.status === 'in_use' && k.algorithm !== 'HS256')) {
    const waiting =
      keys.find((k) => k.status === 'standby' && k.algorithm !== 'HS256') ??
      (await ask('POST', '/config/auth/signing-keys', { algorithm: 'ES256' }))
    await ask('PATCH', `/config/auth/signing-keys/${waiting.id}`, { status: 'in_use' })
    console.log('sessions: signed with a key pair from now on')
  }
  await ask('PATCH', '/config/realtime', { suspend: true })
  console.log('live channels: off, Creed does not use them')
  // Supabase's own helper, which switches the row rules on for every new table. It works without anybody being allowed to call it
  await sql(`do $$ begin
    if to_regprocedure('public.rls_auto_enable()') is not null then
      revoke all on function public.rls_auto_enable() from public, anon, authenticated, service_role;
    end if;
  end $$`)
  await ask('PUT', '/ssl-enforcement', { requestedConfig: { database: true } })
  try {
    await ask('POST', '/network-restrictions/apply', NOBODY)
    console.log('port of the database: shut for everybody')
  } catch (e) {
    console.log(`port of the database: NOT shut, only its password protects it (${e.message})`)
  }
  await awake()
}

// ---------------------------------------------------------------------------------------------------------------------- push
const filesHere = () =>
  readdirSync('supabase/migrations')
    .filter((f) => /^\d{14}_\w+\.sql$/.test(f))
    .sort()
const versionsThere = async () =>
  (await sql('select version from supabase_migrations.schema_migrations order by 1')).map(
    (r) => r.version,
  )

async function push() {
  await awake()
  await sql(`create schema if not exists supabase_migrations;
    create table if not exists supabase_migrations.schema_migrations (version text not null primary key);
    alter table supabase_migrations.schema_migrations add column if not exists statements text[], add column if not exists name text;
    create table if not exists supabase_migrations.creed_parts (version text, n int, part text not null, primary key (version, n));`)
  const there = await versionsThere()
  const here = filesHere()
  const strange = there.filter((v) => !here.some((f) => f.startsWith(v)))
  if (strange.length)
    stop(
      `The database has changes this folder does not know (${strange.join(', ')}). Get the newest code first.`,
    )
  const waiting = here.filter((f) => !there.includes(f.slice(0, 14)))
  if (waiting.some((f) => f.slice(0, 14) < (there.at(-1) ?? '')))
    stop('A new file is dated before one that already ran. Give it a later number.')
  for (const f of waiting) {
    const text = readFileSync(`supabase/migrations/${f}`, 'utf8')
    const started = Date.now()
    // One very long message may be refused, so a file travels in parts, cut at the end of a line, and is put together there.
    const parts = text.match(/[^]{1,100000}(?:\n|$)/g) ?? []
    for (const [n, part] of parts.entries())
      await sql(
        'insert into supabase_migrations.creed_parts (version, n, part) values ($1, $2::int, $3) on conflict (version, n) do update set part = excluded.part',
        [f.slice(0, 14), n, part],
      )
    // One single command: all of the file and the note that it ran, or nothing at all. Asked a second time it does nothing.
    await sql(`do $creed_push$
      declare v_file text;
      begin
        perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('creed push'));
        if exists (select 1 from supabase_migrations.schema_migrations where version = '${f.slice(0, 14)}') then return; end if;
        select string_agg(p.part, '' order by p.n) into v_file from supabase_migrations.creed_parts p
          where p.version = '${f.slice(0, 14)}' and p.n < ${parts.length};
        if md5(v_file) is distinct from '${createHash('md5').update(text).digest('hex')}' then
          raise exception 'the file did not arrive whole';
        end if;
        execute v_file;
        insert into supabase_migrations.schema_migrations (version, name) values ('${f.slice(0, 14)}', '${f.slice(15, -4)}');
        delete from supabase_migrations.creed_parts p where p.version = '${f.slice(0, 14)}';
      end $creed_push$`)
    console.log(`${f}: ${((Date.now() - started) / 1000).toFixed(1)} s`)
  }
  await sql(`notify pgrst, 'reload config'; notify pgrst, 'reload schema'`)
  console.log(
    waiting.length ? 'the database is up to date' : 'nothing to do, the database is up to date',
  )
}

// ---------------------------------------------------------------------------------------------------------------------- keys
const doorKey = () =>
  createHash('sha256')
    .update(process.env.SUPABASE_DOOR_KEY ?? '')
    .digest('hex')

async function keys() {
  if (!/^\S{32,}$/.test(process.env.SUPABASE_DOOR_KEY ?? ''))
    stop('SUPABASE_DOOR_KEY is missing: openssl rand -hex 32')
  if (!/^\S{32,}$/.test(process.env.JOBS_SECRET ?? ''))
    stop('JOBS_SECRET is missing: openssl rand -base64 32')
  // only the fingerprint is stored. An older key stays until you delete its row, so a change needs no break
  await sql('insert into app_private.door_keys (hash) values ($1) on conflict do nothing', [
    doorKey(),
  ])
  for (const [name, value] of [
    ['creed_app_url', site],
    ['creed_jobs_secret', process.env.JOBS_SECRET],
  ]) {
    const [old] = await sql('select id from vault.secrets where name = $1', [name])
    if (old) await sql('select vault.update_secret($1::uuid, $2)', [old.id, value])
    else await sql('select vault.create_secret($1, $2)', [value, name])
  }
  console.log('door key and timers: set')
}

// --------------------------------------------------------------------------------------------------------------------- check
async function check() {
  let wrong = 0
  const say = (ok, text, detail = '') => {
    if (!ok) wrong++
    console.log(`${ok ? 'ok   ' : 'WRONG'} ${text}${!ok && detail ? `: ${detail}` : ''}`)
  }
  const look = async (text, test) => {
    try {
      const detail = await test()
      say(detail === true, text, detail === true ? '' : detail)
    } catch (e) {
      say(false, text, e.message)
    }
  }
  const differs = (want, is) =>
    Object.entries(want)
      .filter(([k, v]) => String(is[k] ?? '') !== String(v))
      .map(([k]) => k)
      .join(', ') || true

  await look('the project runs, with Postgres 17', async () => {
    const p = await ask('GET', '')
    return (
      (p.status === 'ACTIVE_HEALTHY' && /^17/.test(p.database.version)) ||
      `${p.status}, ${p.database.version}`
    )
  })
  await look('the sign-in service is the one our tests run with', async () => {
    const [{ info }] = await ask('GET', '/health?services=auth')
    const ours = readFileSync('supabase/gotrue-version', 'utf8').trim()
    return (
      info?.version === ours ||
      `${info?.version} online, ${ours} here. Put the new number into supabase/gotrue-version and run all tests`
    )
  })
  await look('sign-in settings', async () => differs(AUTH, await ask('GET', '/config/auth')))
  await look('sessions signed with a key pair', async () =>
    (await ask('GET', '/config/auth/signing-keys')).keys.some(
      (k) => k.status === 'in_use' && k.algorithm !== 'HS256',
    ),
  )
  await look('the API shows only what it should', async () =>
    differs(REST, await ask('GET', '/postgrest')),
  )
  await look('the old kind of keys is off', async () => {
    const { enabled } = await ask('GET', '/api-keys/legacy')
    return (
      !enabled || 'switch them off under Project Settings, API Keys, once the app uses the new ones'
    )
  })
  await look('the port of the database is shut', async () => {
    const { config } = await ask('GET', '/network-restrictions')
    return (
      String(config.dbAllowedCidrs) === String(NOBODY.dbAllowedCidrs) ||
      `open for ${config.dbAllowedCidrs}`
    )
  })
  await look('all files of supabase/migrations ran', async () => {
    const there = await versionsThere()
    const missing = filesHere().filter((f) => !there.includes(f.slice(0, 14)))
    return !missing.length || missing.join(', ')
  })
  await look('the database asks for the door key', async () => {
    const [{ n }] = await sql('select count(*)::int n from app_private.door_keys')
    return n > 0
  })
  await look('the timers run and know where the app is', async () => {
    const [r] = await sql(`select
      (select count(*)::int from cron.job where active and jobname like 'creed-%') as jobs,
      (select count(*)::int from cron.job_run_details d join cron.job j using (jobid)
        where j.jobname like 'creed-%' and d.status = 'failed' and d.start_time > now() - interval '1 day') as failed,
      (select decrypted_secret from vault.decrypted_secrets where name = 'creed_app_url') as app,
      (select count(*)::int from vault.secrets where name = 'creed_jobs_secret') as secret`)
    return (
      (r.jobs >= 10 && !r.failed && r.app === site && r.secret === 1) ||
      `${r.jobs} timers, ${r.failed} failed today, address ${r.app}, ${r.secret ? '' : 'no '}secret`
    )
  })
  await look('Supabase itself finds no open door', async () => {
    const { lints } = await ask('GET', '/advisors/security')
    const bad = lints.filter((l) => l.level === 'ERROR')
    return !bad.length || [...new Set(bad.map((l) => l.title ?? l.name))].join(', ')
  })
  await look('Supabase makes backups', async () => {
    const b = await ask('GET', '/database/backups')
    return (
      Boolean(b.pitr_enabled || b.backups?.length) ||
      'none yet. The free plan makes none, Pro makes one every day'
    )
  })
  console.log(wrong ? `${wrong} to look at` : 'everything is as it should be')
  process.exitCode = wrong ? 1 : 0
}

await { settings, push, keys, check }[what]().catch((e) => stop(e.message))

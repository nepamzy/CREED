import { afterAll, describe, expect, it } from 'vitest'
import { pool } from './helpers'

afterAll(async () => {
  await pool.end()
})

describe('schema hygiene (asserted from the catalog)', () => {
  it('every SECURITY DEFINER function pins search_path', async () => {
    const r = await pool.query(`
      select n.nspname || '.' || p.proname as fn, p.proconfig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where p.prosecdef and n.nspname in ('public','app_private')`)
    expect(r.rowCount).toBeGreaterThan(8)
    for (const row of r.rows) {
      const cfg: string[] = row.proconfig ?? []
      expect(
        cfg.some((s) => s.startsWith('search_path=')),
        `search_path on ${row.fn}`,
      ).toBe(true)
    }
  })
  it('no function changes or empties a whole table at once: through the API the database refuses that', async () => {
    const r = await pool.query(`
      select n.nspname || '.' || p.proname as fn, p.prosrc as src
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
      where n.nspname in ('public','app_private','creed_door') and l.lanname in ('sql','plpgsql')`)
    const whole: string[] = []
    for (const { fn, src } of r.rows) {
      const text = (src as string).replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''")
      for (const command of text.toLowerCase().split(';'))
        for (const m of command.matchAll(
          /(?<!do )\b(update\s+(only\s+)?[\w.]+(\s+(as\s+)?\w+)?\s+set\b|delete\s+from\s+[\w.]+)/g,
        ))
          if (!/\bwhere\b/.test(command.slice(m.index))) whole.push(`${fn}: ${m[0]}`)
    }
    expect(whole).toEqual([])
  })
  // The ONLY functions anonymous visitors may execute: the shop window (approved shops, active items, no personal data).
  // Adding to this list needs a conscious review; security-regression.test.ts says why each one is there.
  const ANON_ALLOWLIST = [
    'browse_products',
    'browse_vendors',
    'creed_facts',
    'get_product',
    'get_shop',
    'get_vendor_reviews',
    'product_packs',
    'home_feed',
    'list_areas',
    'list_categories',
    'pays_first',
    'price_guest_cart',
    'product_cards',
    'referral_check',
    'search_suggest',
    'sitemap_entries',
  ].map((name) => `public.${name}`)
  it('no function in public/app_private is executable by PUBLIC or anon, except the public read allowlist', async () => {
    const r = await pool.query(`
      select n.nspname || '.' || p.proname as fn,
             has_function_privilege('anon', p.oid, 'execute') as anon_exec,
             (select bool_or(a.grantee = 0) from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                where a.privilege_type = 'EXECUTE') as public_exec
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public','app_private')`)
    const anonCan = r.rows
      .filter((row) => row.anon_exec)
      .map((row) => row.fn)
      .sort()
    expect(anonCan).toEqual([...ANON_ALLOWLIST].sort())
    for (const row of r.rows) expect(row.public_exec, `PUBLIC can execute ${row.fn}`).not.toBe(true)
  })
  it('service-role-only and internal functions are not executable by authenticated', async () => {
    for (const fn of [
      'public.rate_limit_hit(text,integer,integer)',
      'public.rate_limit_undo(text)',
      'public.record_security_event(uuid,text,jsonb)',
      'app_private.audit_write(uuid,text,text,text,jsonb)',
      'app_private.handle_new_user()',
      'public.expire_unpaid_orders()',
      'app_private.payment_group_for(uuid,uuid[])',
      'app_private.price_lines(uuid,jsonb)',
    ]) {
      const r = await pool.query(
        `select has_function_privilege('authenticated', $1::regprocedure, 'execute') as x`,
        [fn],
      )
      expect(r.rows[0].x, fn).toBe(false)
    }
  })
  it('RLS is enabled on every table in public and app_private', async () => {
    const r = await pool.query(`
      select n.nspname || '.' || c.relname as t, c.relrowsecurity as rls
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and n.nspname in ('public','app_private')`)
    expect(r.rowCount).toBeGreaterThan(8)
    for (const row of r.rows) expect(row.rls, row.t).toBe(true)
  })
  it('every public table exposed to authenticated has a RESTRICTIVE MFA/aal2 policy', async () => {
    const r = await pool.query(`
      select c.relname,
        exists (select 1 from pg_policy p where p.polrelid = c.oid and not p.polpermissive) as has_restrictive
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and n.nspname = 'public' and
        has_any_column_privilege('authenticated', c.oid, 'select')`)
    expect(r.rowCount).toBeGreaterThan(5)
    for (const row of r.rows) expect(row.has_restrictive, row.relname).toBe(true)
  })
  it('authenticated has no INSERT/DELETE on public tables and UPDATE only on profiles.display_name', async () => {
    const t = await pool.query(`
      select table_name, privilege_type from information_schema.role_table_grants
      where grantee = 'authenticated' and table_schema = 'public'
        and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE')`)
    expect(t.rows).toEqual([])
    const c = await pool.query(`
      select table_name, column_name from information_schema.column_privileges
      where grantee = 'authenticated' and table_schema = 'public' and privilege_type in ('UPDATE','INSERT')`)
    expect(c.rows).toEqual([{ table_name: 'profiles', column_name: 'display_name' }])
  })
  it('anon has no table privileges at all', async () => {
    const r = await pool.query(`
      select table_schema, table_name from information_schema.role_table_grants
      where grantee = 'anon' and table_schema in ('public','app_private')`)
    expect(r.rows).toEqual([])
  })
})

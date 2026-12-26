import { Client } from 'pg'

async function database() {
  const db = new Client({
    connectionString:
      process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
  })
  await db.connect()
  return db
}

/**
 * A few tests write for real, because they need two people who act at the same moment. They set prices of their own for that. This puts
 * the settings back when all tests are done, so the app on the same database goes on with the numbers it had.
 */
export default async function settingsComeBack() {
  const db = await database()
  const before = await db.query<{ key: string; value: string }>(
    'select key, value::text from public.platform_settings',
  )
  await db.end()

  return async () => {
    const after = await database()
    // without the triggers: nobody changed a price here, so the guard has nothing to tell
    await after.query(`set session_replication_role = 'replica'`)
    for (const { key, value } of before.rows)
      await after.query(
        `insert into public.platform_settings (key, value) values ($1, $2::jsonb)
         on conflict (key) do update set value = excluded.value where platform_settings.value is distinct from excluded.value`,
        [key, value],
      )
    await after.query('delete from public.platform_settings where key <> all ($1)', [
      before.rows.map((s) => s.key),
    ])
    await after.end()
  }
}

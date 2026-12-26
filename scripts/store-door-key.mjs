// Tells the LOCAL database which key the app sends with every question (SUPABASE_DOOR_KEY in .env.local). Only its fingerprint is stored.
// From then on the database answers nobody who does not send it. Online the same is done once while setting up (see the README).
import { createHash } from 'node:crypto'
import pg from 'pg'

process.loadEnvFile('.env.local')
const key = process.env.SUPABASE_DOOR_KEY
const url = process.env.DATABASE_URL ?? ''
if (!key) throw new Error('SUPABASE_DOOR_KEY is missing in .env.local')
if (!/@(127\.0\.0\.1|localhost):/.test(url))
  throw new Error('This script is for the local database only')
const db = new pg.Client(url)
await db.connect()
await db.query('delete from app_private.door_keys')
await db.query('insert into app_private.door_keys (hash) values ($1)', [
  createHash('sha256').update(key).digest('hex'),
])
await db.end()
console.log('the database now asks for the key of .env.local')

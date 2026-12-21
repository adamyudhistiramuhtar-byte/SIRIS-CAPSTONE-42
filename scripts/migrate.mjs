import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { readMigrations, runMigrations } from './migration-runner.mjs';

const connectionString = process.env.DATABASE_MIGRATION_URL;
if (!connectionString) throw new Error('DATABASE_MIGRATION_URL wajib diisi untuk menjalankan DDL.');
const directory = fileURLToPath(new URL('../database/migrations', import.meta.url));
const migrations = await readMigrations(directory);
const client = new pg.Client({ connectionString });
await client.connect();
try {
  await runMigrations(client, migrations);
} finally {
  await client.end();
}

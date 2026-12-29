import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { readMigrations, readUjiV2Migrations, requireUjiV2MigrationTarget, runMigrations } from './migration-runner.mjs';

const directory = fileURLToPath(new URL('../database/migrations', import.meta.url));
const argumentsList = process.argv.slice(2);
const useUjiV2 = argumentsList.length === 1 && argumentsList[0] === '--uji-v2';
if (argumentsList.length && !useUjiV2) throw new Error('Argumen migrasi tidak dikenal. Gunakan --uji-v2 untuk database gate lokal.');
if (!useUjiV2) await import('dotenv/config');
const connectionString = process.env.DATABASE_MIGRATION_URL;
if (!connectionString) throw new Error('DATABASE_MIGRATION_URL wajib diisi untuk menjalankan DDL.');
const expectedDatabase = useUjiV2 ? requireUjiV2MigrationTarget(connectionString, process.env.NODE_ENV) : null;
const migrations = await (useUjiV2 ? readUjiV2Migrations(directory) : readMigrations(directory));
const client = new pg.Client({ connectionString });
await client.connect();
try {
  if (expectedDatabase) {
    const { rows: [server] } = await client.query('SELECT current_database() AS database');
    if (server?.database !== expectedDatabase) throw new Error('Database aktual tidak cocok dengan target migrasi tes v2.0.');
  }
  await runMigrations(client, migrations);
} finally {
  await client.end();
}

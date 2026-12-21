import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function readMigrations(directory) {
  const files = (await readdir(directory)).filter((name) => /^\d{3}_.+\.sql$/.test(name)).sort();
  return Promise.all(files.map(async (filename) => ({
    filename,
    sql: await readFile(join(directory, filename), 'utf8'),
  })));
}

// A dedicated connection keeps the lock through journal initialization and every commit.
export async function runMigrations(client, migrations, log = console.log) {
  const lock = "hashtext('siris-schema-migrations')";
  await client.query(`SELECT pg_advisory_lock(${lock})`);
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS siris_schema_migrations (
      filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    await client.query('ALTER TABLE siris_schema_migrations ADD COLUMN IF NOT EXISTS content_hash TEXT');
    for (const { filename, sql } of migrations) {
      const contentHash = createHash('sha256').update(sql).digest('hex');
      const existing = await client.query(
        'SELECT content_hash FROM siris_schema_migrations WHERE filename = $1', [filename],
      );
      if (existing.rowCount) {
        const recorded = existing.rows[0].content_hash;
        if (recorded && recorded !== contentHash) {
          throw new Error(`Migration content drift detected (${filename}); recorded=${recorded} actual=${contentHash}.`);
        }
        if (!recorded) {
          await client.query(
            'UPDATE siris_schema_migrations SET content_hash = $2 WHERE filename = $1',
            [filename, contentHash],
          );
          log(`HASH BACKFILL ${filename}`);
        }
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO siris_schema_migrations(filename, content_hash) VALUES ($1, $2)',
          [filename, contentHash],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration failed (${filename}); success was not confirmed.`, { cause: error });
      }
      log(`APPLIED ${filename}`);
    }
  } finally {
    await client.query(`SELECT pg_advisory_unlock(${lock})`);
  }
}

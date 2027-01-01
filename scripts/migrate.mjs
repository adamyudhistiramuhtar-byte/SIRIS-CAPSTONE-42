import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  readMigrations, readStagingMigrationPlan, readUjiV2Migrations, requireUjiV2MigrationTarget,
  runMigrations, withMigrationLock,
} from './migration-runner.mjs';
import { requireStagingDatabase, verifyStagingConnection } from './staging-database.mjs';

const directory = fileURLToPath(new URL('../database/migrations', import.meta.url));
const argumentsList = process.argv.slice(2);
const useUjiV2 = argumentsList.length === 1 && argumentsList[0] === '--uji-v2';
const planOnly = argumentsList.join(' ') === '--staging-uji --plan';
const checkOnly = planOnly || argumentsList.join(' ') === '--staging-uji --check';
const useStaging = checkOnly || argumentsList.join(' ') === '--staging-uji';
if (argumentsList.length && !useUjiV2 && !useStaging) throw new Error('Argumen migrasi tidak dikenal.');
if (!useUjiV2 && !useStaging) await import('dotenv/config');
if (!useStaging && process.env.SIRIS_DEPLOYMENT_ENV === 'staging') {
  throw new Error('Profil staging memerlukan jalur --staging-uji.');
}
const connectionString = process.env.DATABASE_MIGRATION_URL;
if (!connectionString) throw new Error('DATABASE_MIGRATION_URL wajib diisi untuk menjalankan DDL.');
const expectedDatabase = useUjiV2 ? requireUjiV2MigrationTarget(connectionString, process.env.NODE_ENV) : null;
const migrations = await (useUjiV2 || useStaging ? readUjiV2Migrations(directory) : readMigrations(directory));

async function migrateStaging() {
  const migration = requireStagingDatabase(process.env, connectionString);
  const runtime = requireStagingDatabase(process.env);
  if (migration.target.host !== runtime.target.host || migration.role === runtime.role
    || decodeURIComponent(migration.target.password) === decodeURIComponent(runtime.target.password)) {
    throw new Error('Migrator dan runtime staging harus memakai role dan kredensial terpisah pada satu server.');
  }
  if (!checkOnly && process.env.SIRIS_STAGING_MIGRATION_APPROVED !== 'yes') {
    throw new Error('Migrasi staging memerlukan SIRIS_STAGING_MIGRATION_APPROVED=yes.');
  }

  const runtimeClient = new pg.Client({ connectionString: process.env.DATABASE_URL });
  const migrator = new pg.Client({ connectionString });
  try {
    await runtimeClient.connect();
    await verifyStagingConnection(runtimeClient, runtime);
    await migrator.connect();
    await verifyStagingConnection(migrator, migration);
    const { rows: roles } = await migrator.query(`
      SELECT rolname, NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
        AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid) AS restricted,
        has_schema_privilege(rolname, 'public', 'CREATE')
        OR has_database_privilege(rolname, current_database(), 'CREATE') AS can_create,
        rolcanlogin
      FROM pg_roles WHERE rolname = ANY($1)
    `, [[runtime.role, migration.role]]);
    if (roles.length !== 2 || roles.some((role) => !role.restricted || !role.rolcanlogin
      || role.can_create !== (role.rolname === migration.role))) {
      throw new Error('Izin role staging gagal diverifikasi.');
    }

    await withMigrationLock(migrator, async () => {
      const pending = await readStagingMigrationPlan(migrator, migrations);
      console.log(`STAGING_MIGRATION_PLAN database=${migration.database} applied=${migrations.length - pending.length} pending=${pending.length}`);
      if (checkOnly) {
        for (const { filename } of pending) console.log(`PENDING ${filename}`);
        if (!planOnly && pending.length) throw new Error('Migrasi staging belum lengkap.');
        if (planOnly) return;
      } else {
        await runMigrations(migrator, migrations, console.log, runtime.role);
        // Expose one readiness bit to the API while keeping the migration journal private.
        const { rows: [view] } = await migrator.query(`
          SELECT format('CREATE OR REPLACE VIEW public.siris_staging_ready AS
            SELECT COALESCE(jsonb_object_agg(filename, content_hash) = %L::jsonb, false) AS ready
            FROM public.siris_schema_migrations', jsonb_object_agg(filename, content_hash)::text) AS sql
          FROM public.siris_schema_migrations
        `);
        await migrator.query(view.sql);
      }
      const { rows: [schema] } = await migrator.query(`
        SELECT to_regclass('public.users') IS NOT NULL
           AND to_regclass('public.import_batches') IS NOT NULL
           AND to_regclass('public.workflow_outbox') IS NOT NULL AS present,
           has_table_privilege($1, 'public.siris_schema_migrations', 'SELECT,INSERT,UPDATE,DELETE') AS runtime_journal_access
      `, [runtime.role]);
      const { rows: [runtimeState] } = await runtimeClient.query('SELECT ready FROM public.siris_staging_ready');
      const remaining = await readStagingMigrationPlan(migrator, migrations);
      if (!runtimeState?.ready || remaining.length || !schema.present || schema.runtime_journal_access) {
        throw new Error('Verifikasi skema staging setelah migrasi gagal.');
      }
      console.log(`STAGING_MIGRATION_VERIFIED database=${migration.database} total=${migrations.length}`);
    });
  } finally {
    await Promise.allSettled([runtimeClient.end(), migrator.end()]);
  }
}

if (useStaging) {
  try {
    await migrateStaging();
  } catch (error) {
    console.error('STAGING_MIGRATION_FAILED', error.code ?? error.message);
    process.exitCode = 1;
  }
} else {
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
}

#!/usr/bin/env node
import 'dotenv/config';
import pg from 'pg';

const apply = process.argv.includes('--apply');
const confirmed = process.env.SIRIS_CONFIRM_DB_ROLE_PROVISION === 'yes';
const migrationUrl = process.env.DATABASE_MIGRATION_URL ?? '';
const runtimeRole = process.env.SIRIS_RUNTIME_ROLE ?? 'siris_app';
const migratorRole = process.env.SIRIS_MIGRATOR_ROLE ?? 'siris_migrator';
const runtimePassword = process.env.SIRIS_RUNTIME_DB_PASSWORD ?? '';
const migratorPassword = process.env.SIRIS_MIGRATOR_DB_PASSWORD ?? '';

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

if (!migrationUrl) fail('DATABASE_MIGRATION_URL wajib diisi (role DDL, bukan runtime).');
if (apply && !confirmed) fail('Mode --apply memerlukan SIRIS_CONFIRM_DB_ROLE_PROVISION=yes.');
if (apply && (!runtimePassword || !migratorPassword)) {
  fail('SIRIS_RUNTIME_DB_PASSWORD dan SIRIS_MIGRATOR_DB_PASSWORD wajib untuk --apply (nilai tidak pernah dicetak).');
}

let databaseName = '';
try {
  databaseName = decodeURIComponent(new URL(migrationUrl).pathname.replace(/^\//, ''));
} catch {
  fail('DATABASE_MIGRATION_URL tidak dapat diparse.');
}
if (!databaseName) fail('Nama database tidak ditemukan pada DATABASE_MIGRATION_URL.');

const failures = [];
const client = new pg.Client({ connectionString: migrationUrl });

async function execFormat(template, ...params) {
  if (!apply) {
    console.log(`PLAN: ${template}`);
    return;
  }
  const built = params.length
    ? await client.query(
        `SELECT format($1::text, ${params.map((_, index) => `$${index + 2}::text`).join(', ')}) AS stmt`,
        [template, ...params],
      )
    : await client.query('SELECT format($1::text) AS stmt', [template]);
  await client.query(built.rows[0].stmt);
  console.log(`APPLIED: ${template}`);
}

async function roleExists(name) {
  const result = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [name]);
  return result.rowCount > 0;
}

async function ensureRole(name, password) {
  const exists = await roleExists(name);
  if (!exists) {
    await execFormat('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', name, password);
    return;
  }
  console.log(`OK: role ${name} sudah ada (atribut akan dinormalisasi)`);
  await execFormat('ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', name, password);
}

async function attempt(label, action) {
  try {
    await action();
  } catch (error) {
    failures.push(`${label}: ${error.message}`);
    console.error(`FAILED: ${label} — ${error.message}`);
  }
}

await client.connect();
try {
  console.log(`Mode: ${apply ? 'APPLY' : 'DRY-RUN'} | database: ${databaseName} | runtime: ${runtimeRole} | migrator: ${migratorRole}`);
  await attempt('create migrator role', () => ensureRole(migratorRole, migratorPassword));
  await attempt('create runtime role', () => ensureRole(runtimeRole, runtimePassword));
  await attempt('grant connect', () => execFormat('GRANT CONNECT ON DATABASE %I TO %I', databaseName, migratorRole));
  await attempt('grant connect runtime', () => execFormat('GRANT CONNECT ON DATABASE %I TO %I', databaseName, runtimeRole));
  await attempt('grant schema usage runtime', () => execFormat('GRANT USAGE ON SCHEMA public TO %I', runtimeRole));
  await attempt('grant schema create migrator', () => execFormat('GRANT CREATE ON SCHEMA public TO %I', migratorRole));
  await attempt('revoke public create', () => execFormat('REVOKE CREATE ON SCHEMA public FROM PUBLIC'));
  await attempt('revoke runtime create', () => execFormat('REVOKE CREATE ON SCHEMA public FROM %I', runtimeRole));
  const { rows: [journal] } = await client.query(
    "SELECT to_regclass('public.siris_schema_migrations') IS NOT NULL AS present",
  );
  const grantDml = 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %I';
  await attempt('grant dml runtime', () => journal.present
    ? execFormat(`${grantDml}; REVOKE ALL ON TABLE public.siris_schema_migrations FROM %I`, runtimeRole, runtimeRole)
    : execFormat(grantDml, runtimeRole));
  await attempt('grant sequence runtime', () => execFormat('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I', runtimeRole));
  await attempt('default tables migrator', () => execFormat(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I',
    migratorRole,
    runtimeRole,
  ));
  await attempt('default sequences migrator', () => execFormat(
    'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO %I',
    migratorRole,
    runtimeRole,
  ));

  const roles = await client.query(
    'SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolcanlogin FROM pg_roles WHERE rolname = ANY($1) ORDER BY rolname',
    [[runtimeRole, migratorRole]],
  );
  console.log('VERIFY roles:');
  for (const row of roles.rows) console.log(`  ${JSON.stringify(row)}`);

  if (roles.rows.some((row) => row.rolname === runtimeRole)) {
    const runtimeCreate = await client.query(
      "SELECT has_schema_privilege($1, 'public', 'CREATE') AS allowed",
      [runtimeRole],
    );
    console.log(`VERIFY ${runtimeRole} CREATE on public: ${runtimeCreate.rows[0].allowed}`);
    if (apply) {
      for (const row of roles.rows) {
        if (row.rolsuper || row.rolcreatedb || row.rolcreaterole) {
          failures.push(`role ${row.rolname} masih memiliki atribut istimewa`);
        }
      }
      if (runtimeCreate.rows[0].allowed === true) failures.push(`${runtimeRole} masih dapat CREATE pada schema public`);
    }
  } else {
    console.log(`VERIFY ${runtimeRole}: belum dibuat (dry-run; jalankan --apply setelah otorisasi)`);
  }
} finally {
  await client.end();
}

if (failures.length > 0) {
  console.error(`Provisi role selesai dengan ${failures.length} kegagalan:`);
  for (const item of failures) console.error(`  - ${item}`);
  process.exit(1);
}

console.log(apply ? 'SELESAI: role runtime dan migrasi siap.' : 'DRY-RUN selesai. Jalankan dengan --apply setelah otorisasi owner.');

// Only called by the release harness inside its disposable PostgreSQL 16 cluster.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import request from 'supertest';
import { requireUjiV2MigrationTarget } from '../../scripts/migration-runner.mjs';

const source = process.env.DATABASE_MIGRATION_URL;
assert.equal(requireUjiV2MigrationTarget(source, process.env.NODE_ENV), 'siris_ci');
const url = new URL(source);
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.port, process.argv[2]);
const database = 'siris_staging_uji_gate';
const admin = new pg.Client({ connectionString: source });
await admin.connect();
try {
  await admin.query('CREATE DATABASE siris_staging_uji_gate OWNER siris_migrator');
} finally {
  await admin.end();
}
url.pathname = '/' + database;
const setup = new pg.Client({ connectionString: url.href });
await setup.connect();
try {
  await setup.query(`
    CREATE EXTENSION "uuid-ossp";
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO siris_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE siris_migrator IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO siris_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE siris_migrator IN SCHEMA public
      GRANT USAGE, SELECT ON SEQUENCES TO siris_app;
  `);
} finally {
  await setup.end();
}

function connection(role) {
  const target = new URL(url);
  target.username = role;
  target.password = randomBytes(24).toString('hex');
  return target.href;
}
const migrator = connection('siris_migrator');
const runtime = connection('siris_app');
const profile = {
  ...process.env, NODE_ENV: 'production', SIRIS_DEPLOYMENT_ENV: 'staging',
  SIRIS_STAGING_DATABASE: database, DATABASE_MIGRATION_URL: migrator, DATABASE_URL: runtime,
  ALLOWED_ORIGIN: 'https://staging.siris.example', SIRIS_SESSION_COOKIE_SECURE: 'true',
};
function check(command, args, expected, env = profile) {
  const result = spawnSync(command, args, { env, encoding: 'utf8' });
  assert.equal(result.status, expected, args.join(' ') + ' exit=' + result.status);
  return result.stdout;
}
const preflight = ['deploy/staging-templates/preflight.sh'];
assert.match(check('bash', [...preflight, '--plan'], 0), /applied=0 pending=38/);
assert.match(check('bash', preflight, 1), /applied=0 pending=38/);
check('node', ['scripts/migrate.mjs'], 0, { ...process.env, DATABASE_MIGRATION_URL: migrator });
assert.match(check('bash', preflight, 1), /applied=23 pending=15/);

Object.assign(process.env, profile);
delete process.env.DATABASE_MIGRATION_URL;
const { app } = await import('../../apps/api/dist/app.js');
const { closeDbPool } = await import('../../apps/api/dist/shared/db/pool.js');
try {
  await request(app).get('/ready').expect(503);
  const apply = () => check('node', ['scripts/migrate.mjs', '--staging-uji'], 0,
    { ...profile, SIRIS_STAGING_MIGRATION_APPROVED: 'yes' });
  assert.match(apply(), /STAGING_MIGRATION_VERIFIED .*total=38/);
  assert.match(apply(), /applied=38 pending=0/);
  assert.match(check('bash', preflight, 0), /PREFLIGHT_RESULT=PASS/);
  await request(app).get('/ready').expect(200);
  const owner = new pg.Client({ connectionString: migrator });
  await owner.connect();
  try {
    await owner.query("DELETE FROM siris_schema_migrations WHERE filename LIKE '039_%'");
    await request(app).get('/ready').expect(503);
    assert.match(check('bash', preflight, 1), /applied=37 pending=1/);
  } finally {
    await owner.end();
  }
  console.info('Staging UJI readiness verified: incomplete 503, complete 200, missing entry 503');
} finally {
  await closeDbPool();
}

import { randomBytes, scrypt as scryptCallback } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import { requireStagingDatabase, verifyStagingConnection } from './staging-database.mjs';

const scrypt = promisify(scryptCallback);
const args = process.argv.slice(2);
const staging = args.length === 1 && args[0] === '--staging-uji';
if (args.length && !staging) throw new Error('Argumen seed akun tidak dikenal.');
if (!staging) await import('dotenv/config');
if (
  (!staging && (process.env.NODE_ENV === 'production' || process.env.SIRIS_DEPLOYMENT_ENV === 'staging')) ||
  process.env.SIRIS_UJI_AUTH_ENABLED !== 'true' ||
  process.env.SIRIS_UJI_SEED_ENABLED !== 'true'
) {
  throw new Error(
    'Seed akun memerlukan SIRIS_UJI_AUTH_ENABLED=true, SIRIS_UJI_SEED_ENABLED=true dan profil UJI.',
  );
}
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL wajib diisi.');
const stagingTarget = staging ? requireStagingDatabase(process.env, connectionString) : null;
const accounts = [
  ['PURCHASING', 'PURCHASING'],
  ['WAREHOUSE', 'WAREHOUSE'],
  ['PRODUCTION', 'PRODUCTION'],
  ['MANAGEMENT', 'MANAGEMENT'],
].map(([key, role]) => {
  const username = process.env[`SIRIS_UJI_${key}_USERNAME`]?.trim();
  const password = process.env[`SIRIS_UJI_${key}_PASSWORD`];
  if (
    !username ||
    !username.startsWith('uji_') ||
    username.length > 64 ||
    !password ||
    password.length < 12
  )
    throw new Error(
      `Configure a uji_-prefixed username and password (minimum 12 characters) for ${key} via local environment.`,
    );
  return { key, role, username, password };
});
if (new Set(accounts.map((account) => account.username)).size !== accounts.length)
  throw new Error('Setiap role harus memakai username UJI yang berbeda.');
if (staging && new Set(accounts.map((account) => account.password)).size !== accounts.length)
  throw new Error('Setiap akun staging harus memakai kata sandi yang berbeda.');

async function passwordHash(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$16384$8$1$${salt.toString('hex')}$${Buffer.from(key).toString('hex')}`;
}

const pool = new pg.Pool({ connectionString });
const client = await pool.connect();
try {
  if (stagingTarget) await verifyStagingConnection(client, stagingTarget);
  await client.query('BEGIN');
  const warehouse = await client.query(
    "INSERT INTO warehouses(code,name,description,is_active) VALUES('WH-01','Gudang UJI','Gudang sintetis untuk sesi UJI',TRUE) ON CONFLICT(code) DO UPDATE SET is_active=TRUE RETURNING id",
  );
  for (const account of accounts) {
    const existing = await client.query('SELECT role FROM users WHERE username = $1', [
      account.username,
    ]);
    if (existing.rowCount && existing.rows[0].role !== account.role)
      throw new Error(
        `Username ${account.username} sudah terdaftar dengan role berbeda; seed dihentikan.`,
      );
    const hash = await passwordHash(account.password);
    const user = await client.query(
      `INSERT INTO users(username,password_hash,full_name,role,is_active)
      VALUES($1,$2,$3,$4,TRUE)
      ON CONFLICT(username) DO UPDATE SET password_hash=EXCLUDED.password_hash,full_name=EXCLUDED.full_name,role=EXCLUDED.role,is_active=TRUE
      RETURNING id`,
      [account.username, hash, `Akun ${account.key} UJI`, account.role],
    );
    if (existing.rowCount) {
      await client.query('UPDATE auth_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1 AND revoked_at IS NULL',
        [user.rows[0].id]);
    }
    await client.query(
      'INSERT INTO user_warehouses(user_id,warehouse_id) VALUES($1,$2) ON CONFLICT(user_id,warehouse_id) DO NOTHING',
      [user.rows[0].id, warehouse.rows[0].id],
    );
  }
  await client.query('COMMIT');
  console.log(
    'Seeded four UJI role accounts. Credentials were read from environment and not printed.',
  );
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}

export function requireStagingDatabase(config, connectionString = config.DATABASE_URL) {
  const database = config.SIRIS_STAGING_DATABASE ?? '';
  const target = URL.parse(connectionString ?? '');

  if (config.NODE_ENV !== 'production' || config.SIRIS_DEPLOYMENT_ENV !== 'staging'
    || !/^siris_staging_uji(?:_[a-z0-9]{1,32})?$/.test(database)
    || !target || !['postgres:', 'postgresql:'].includes(target.protocol)
    || !['127.0.0.1', '[::1]'].includes(target.hostname) || !target.port || target.port === '0'
    || !target.username || !target.password || target.search || target.hash
    || target.pathname !== `/${database}`) {
    throw new Error('Target harus PostgreSQL UJI staging loopback yang terdaftar pada SIRIS_STAGING_DATABASE.');
  }

  return { database, target, role: decodeURIComponent(target.username) };
}

export async function verifyStagingConnection(client, expected) {
  const { rows: [observed] } = await client.query(`
    SELECT current_database() AS database, current_user AS role,
           session_user = current_user AS direct_login,
           current_setting('server_version_num')::integer / 10000 AS major,
           current_schema() = 'public' AS schema_ok,
           inet_server_port()::text AS port
  `);
  if (observed.database !== expected.database || observed.role !== expected.role
    || !observed.direct_login || observed.major !== 16 || !observed.schema_ok
    || observed.port !== expected.target.port) {
    throw new Error('Identitas koneksi staging atau versi PostgreSQL 16 gagal diverifikasi.');
  }
}

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { readMigrations, readUjiV2Migrations, runMigrations } from '../../../scripts/migration-runner.mjs';
import { resolveDestructiveMigrationTarget, type MigrationTestTarget } from './migration-guard.js';

/**
 * SRS-44: migrasi, reapply, upgrade dari schema lama, dan pemisahan ACTUAL/UJI.
 * Setiap skenario berjalan pada schema sementara di dalam transaksi yang di-ROLLBACK,
 * sehingga terisolasi dari schema public dan tidak meninggalkan perubahan.
 * Kredensial tidak diambil dari .env: runner wajib memberikan opt-in dan URL eksplisit.
 * Tanpa opt-in eksplisit, suite ini di-skip (bukan gagal) agar `npm test` default tetap
 * dapat berjalan tanpa PostgreSQL; validasi target tetap fail-closed saat opt-in aktif.
 */
const destructiveOptIn = process.env.SIRIS_RUN_DESTRUCTIVE_MIGRATION_TESTS === 'true';
let target: MigrationTestTarget;
const migrationUrl = process.env.DATABASE_MIGRATION_URL ?? '';
const runtimeUrl = process.env.DATABASE_URL ?? '';
const databaseDir = fileURLToPath(new URL('../../../database/', import.meta.url));

const NEW_KINDS = ['EXPECTED', 'COMMITMENT', 'RECEIVING', 'STOCK', 'COUNT'];
const LEGACY_TO_NEW: Record<string, string> = {
  INBOUND_REFERENCE: 'EXPECTED',
  SUPPLIER_COMMITMENT: 'COMMITMENT',
  RECEIVING: 'RECEIVING',
  STOCK: 'STOCK',
  PHYSICAL_COUNT: 'COUNT',
};
const UJI_WAREHOUSE = '00000000-0000-0000-0000-000000000001';
const KIND_CHECK = "CHECK (kind IN ('EXPECTED', 'COMMITMENT', 'RECEIVING', 'STOCK', 'COUNT'))";
const LEGACY_VALUES = "('INBOUND_REFERENCE', 'SUPPLIER_COMMITMENT', 'RECEIVING', 'STOCK', 'PHYSICAL_COUNT')";

/**
 * Tabel yang sudah memakai kind tetapi bentuknya tidak dikenal. Versi 003 sebelumnya
 * hanya menghitung CHECK pada kind sehingga sebagian bentuk ini lolos sebagai "sudah ter-upgrade".
 */
const WRONG_KIND_SHAPES: Record<string, string[]> = {
  "kind TEXT dengan CHECK (kind <> '') (contoh review)": [
    "CREATE TABLE import_batches (id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), kind text NOT NULL CHECK (kind <> ''))",
  ],
  "kind VARCHAR(32) dengan CHECK (kind <> '')": [
    "CREATE TABLE import_batches (id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), kind varchar(32) NOT NULL CHECK (kind <> ''))",
  ],
  'CHECK kind benar tetapi belum tervalidasi (NOT VALID)': [
    'CREATE TABLE import_batches (id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), kind varchar(32) NOT NULL)',
    `ALTER TABLE import_batches ADD CONSTRAINT ck_import_batches_kind ${KIND_CHECK} NOT VALID`,
  ],
  'kolom kind boleh NULL': [
    `CREATE TABLE import_batches (id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), kind varchar(32) ${KIND_CHECK})`,
  ],
  'CHECK tambahan pada kind': [
    `CREATE TABLE import_batches (id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), kind varchar(32) NOT NULL ${KIND_CHECK} CHECK (kind <> 'STOCK'))`,
  ],
};

function sqlFileNames(folder: 'migrations' | 'seeds'): string[] {
  return readdirSync(`${databaseDir}${folder}`)
    .filter((name) => /^\d{3}_.+\.sql$/.test(name))
    .sort();
}

function sql(folder: 'migrations' | 'seeds', name: string): string {
  return readFileSync(`${databaseDir}${folder}/${name}`, 'utf8');
}

async function applyAll(client: pg.Client): Promise<void> {
  for (const name of sqlFileNames('migrations')) await client.query(sql('migrations', name));
  for (const name of sqlFileNames('seeds')) await client.query(sql('seeds', name));
}

async function expectSqlState(client: pg.Client, statement: string, code: string): Promise<void> {
  await client.query('SAVEPOINT expected_failure');
  try {
    await client.query(statement);
    throw new Error(`Query seharusnya gagal dengan SQLSTATE ${code}`);
  } catch (error) {
    expect((error as { code?: string }).code).toBe(code);
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT expected_failure');
  }
}

async function columns(client: pg.Client, table: string): Promise<string[]> {
  const { rows } = await client.query<{ attname: string }>(
    `SELECT attname FROM pg_attribute
     WHERE attrelid = to_regclass($1) AND attnum > 0 AND NOT attisdropped
     ORDER BY attnum`,
    [table],
  );
  return rows.map((row) => row.attname);
}

describe.skipIf(!destructiveOptIn)('SRS-44 migrasi database (target tes terisolasi)', () => {
  const client = new pg.Client({ connectionString: migrationUrl });
  let schemaCounter = 0;

  /** Menjalankan skenario pada schema baru di dalam transaksi yang selalu di-ROLLBACK. */
  async function isolated(scenario: () => Promise<void>): Promise<void> {
    schemaCounter += 1;
    const schema = `${target.schemaPrefix}_isolated_${schemaCounter}`;
    await client.query('BEGIN');
    try {
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET LOCAL search_path TO ${schema}, public`);
      await scenario();
    } finally {
      await client.query('ROLLBACK');
    }
  }

  /**
   * Seperti isolated(), tetapi tanpa transaksi luar maupun savepoint: setiap pernyataan
   * di-commit seperti `psql -f`. Dipakai untuk membuktikan bahwa penolakan 003 tidak
   * meninggalkan perubahan apa pun. Schema sementara dihapus di akhir skenario.
   */
  async function committed(scenario: () => Promise<void>): Promise<void> {
    schemaCounter += 1;
    const schema = `${target.schemaPrefix}_commit_${schemaCounter}`;
    if (!schema.startsWith(`${target.schemaPrefix}_`)) {
      throw new Error(`Refusing to create unowned schema ${schema}`);
    }
    await client.query(`CREATE SCHEMA ${schema}`);
    try {
      await client.query(`SET search_path TO ${schema}, public`);
      await scenario();
    } finally {
      await client.query('RESET search_path');
      await client.query(`DROP SCHEMA ${schema} CASCADE`);
    }
  }

  /** Bentuk import_batches yang dapat diamati: kolom, seluruh constraint, dan isi baris. */
  async function importBatchesState(): Promise<unknown> {
    const { rows: tableColumns } = await client.query(
      `SELECT attname, format_type(atttypid, atttypmod) AS type, attnotnull
       FROM pg_attribute
       WHERE attrelid = to_regclass('import_batches') AND attnum > 0 AND NOT attisdropped
       ORDER BY attnum`,
    );
    const { rows: constraints } = await client.query(
      `SELECT conname, contype, convalidated, pg_get_constraintdef(oid) AS definition
       FROM pg_constraint WHERE conrelid = to_regclass('import_batches') ORDER BY conname`,
    );
    const { rows: data } = await client.query('SELECT to_jsonb(b) AS row FROM import_batches b ORDER BY b.id');
    return { tableColumns, constraints, data };
  }

  async function insertLegacyBatches(): Promise<Map<string, string>> {
    const ids = new Map<string, string>();
    let index = 0;
    for (const legacy of Object.keys(LEGACY_TO_NEW)) {
      index += 1;
      const id = `40000000-0000-4000-8000-00000000000${index}`;
      await client.query(
        `INSERT INTO import_batches (id, warehouse_id, import_type, mode, file_name, file_size_bytes)
         VALUES ($1, $2, $3, 'UJI', $4, 1)`,
        [id, UJI_WAREHOUSE, legacy, `UJI-legacy-${index}.csv`],
      );
      ids.set(id, legacy);
    }
    return ids;
  }

  beforeAll(async () => {
    target = resolveDestructiveMigrationTarget(process.env);
    await client.connect();
  });

  afterAll(async () => {
    if (!target) return;
    const leftover = await client.query<{ schema_name: string }>(
      'SELECT schema_name FROM information_schema.schemata WHERE schema_name LIKE $1',
      [`${target.schemaPrefix}%`],
    );
    await client.end();
    if (leftover.rowCount) {
      throw new Error(`Tes meninggalkan schema: ${leftover.rows.map((row) => row.schema_name).join(', ')}`);
    }
  });

  describe('instalasi bersih', () => {
    it('menerapkan seluruh migrasi dan seed, lalu runner no-op tanpa duplikasi', async () => {
      await committed(async () => {
        const migrations = await readMigrations(`${databaseDir}migrations`);
        const reports: string[] = [];
        const run = () => runMigrations(client, migrations, (message: string) => reports.push(message));
        await run();
        for (const name of sqlFileNames('seeds')) await client.query(sql('seeds', name));
        expect(reports).toEqual(migrations.map(({ filename }: { filename: string }) => `APPLIED ${filename}`));
        const journal = () => client.query('SELECT * FROM siris_schema_migrations ORDER BY filename').then(({ rows }) => rows);
        const recorded = await journal();
        expect(recorded).toHaveLength(migrations.length);
        expect(recorded.every(({ content_hash }) => /^[0-9a-f]{64}$/.test(content_hash))).toBe(true);
        const count = async () =>
          (
            await client.query<{ total: string }>(
              "SELECT (SELECT count(*) FROM materials WHERE mode = 'UJI') + (SELECT count(*) FROM suppliers WHERE mode = 'UJI') AS total",
            )
          ).rows[0].total;
        const before = await count();
        reports.length = 0;
        await run();
        expect(reports).toEqual([]);
        expect(await journal()).toEqual(recorded);
        expect(await count()).toBe(before);

        const batchColumns = await columns(client, 'import_batches');
        expect(batchColumns).toContain('kind');
        expect(batchColumns).not.toContain('import_type');
        for (const table of ['users', 'warehouses', 'user_warehouses', 'materials', 'suppliers', 'evidence_upload_jobs', 'audit_event_batches']) {
          expect(await columns(client, table)).not.toHaveLength(0);
        }
        const { rows: indexes } = await client.query(
          'SELECT indexname FROM pg_indexes WHERE schemaname=current_schema()',
        );
        expect(indexes.map(({ indexname }) => indexname)).toEqual(expect.arrayContaining([
          'uq_receiving_correction_target', 'uq_reconciliation_pair_rules',
          'idx_evidence_jobs_runnable', 'idx_audit_event_batches_lookup',
        ]));
      });
    });

    it('menerima nama kind DOC-07/08/09 dan menolak nama lama', async () => {
      await isolated(async () => {
        await applyAll(client);
        const insert = (kind: string) =>
          `INSERT INTO import_batches (warehouse_id, kind, mode, file_name, file_size_bytes)
           VALUES ('${UJI_WAREHOUSE}', '${kind}', 'UJI', 'UJI-test.csv', 1)`;
        for (const kind of NEW_KINDS) await client.query(insert(kind));
        for (const legacy of ['INBOUND_REFERENCE', 'SUPPLIER_COMMITMENT', 'PHYSICAL_COUNT']) {
          await expectSqlState(client, insert(legacy), '23514');
        }
      });
    });

    it('memisahkan referensi ACTUAL dan UJI: kode sama boleh lintas mode, unik dalam mode', async () => {
      await isolated(async () => {
        await applyAll(client);
        for (const table of ['materials', 'suppliers']) {
          await client.query(
            `INSERT INTO ${table} (code, mode, name) VALUES ('ISOLASI-01', 'UJI', 'Isolasi (UJI)'), ('ISOLASI-01', 'ACTUAL', 'Isolasi (ACTUAL)')`,
          );
          const { rows } = await client.query<{ mode: string }>(
            `SELECT mode FROM ${table} WHERE code = 'ISOLASI-01' ORDER BY mode`,
          );
          expect(rows.map((row) => row.mode)).toEqual(['ACTUAL', 'UJI']);
          await expectSqlState(
            client,
            `INSERT INTO ${table} (code, mode, name) VALUES ('ISOLASI-01', 'UJI', 'Duplikat (UJI)')`,
            '23505',
          );
          await expectSqlState(
            client,
            `INSERT INTO ${table} (code, mode, name) VALUES ('ISOLASI-02', 'PRODUKSI', 'Mode tidak sah')`,
            '23514',
          );
          await expectSqlState(
            client,
            `INSERT INTO ${table} (code, mode, name) VALUES ('  ', 'UJI', 'Kode kosong')`,
            '23514',
          );
        }
      });
    });

    it('seed referensi sintetis hanya berisi mode UJI', async () => {
      await isolated(async () => {
        await applyAll(client);
        const { rows } = await client.query<{ mode: string }>(
          `SELECT DISTINCT mode FROM materials WHERE id::text LIKE '20000000-%'
           UNION SELECT DISTINCT mode FROM suppliers WHERE id::text LIKE '30000000-%'`,
        );
        expect(rows.map((row) => row.mode)).toEqual(['UJI']);
      });
    });
  });

  describe('upgrade dari migrasi 001 lama (import_type)', () => {
    it('memetakan nilai lama, mempertahankan data dan FK, serta aman di-reapply', async () => {
      await committed(async () => {
        const migrations = await readMigrations(`${databaseDir}migrations`);
        const reports: string[] = [];
        const log = (message: string) => reports.push(message);
        await runMigrations(client, migrations.slice(0, 1), log);
        await client.query(sql('seeds', '001_initial_seed.sql'));
        const legacy = await insertLegacyBatches();
        const firstBatch = [...legacy.keys()][0];
        const { rows: stagingRows } = await client.query<{ id: string }>(
          `INSERT INTO staging_rows (batch_id, row_number, raw_payload) VALUES ($1, 1, '{"UJI": true}') RETURNING id`,
          [firstBatch],
        );
        await client.query(
          `INSERT INTO validation_issues (batch_id, staging_row_id, severity, code, message)
           VALUES ($1, $2, 'WARNING', 'OPTIONAL_COMPONENT_ABSENT', 'UJI')`,
          [firstBatch, stagingRows[0].id],
        );

        reports.length = 0;
        await runMigrations(client, migrations, log);
        expect(reports).toEqual(migrations.slice(1).map(({ filename }: { filename: string }) => `APPLIED ${filename}`));

        const batchColumns = await columns(client, 'import_batches');
        expect(batchColumns).toContain('kind');
        expect(batchColumns).not.toContain('import_type');
        const { rows } = await client.query<{ id: string; kind: string }>(
          'SELECT id, kind FROM import_batches ORDER BY id',
        );
        expect(rows).toHaveLength(legacy.size);
        for (const row of rows) expect(row.kind).toBe(LEGACY_TO_NEW[legacy.get(row.id) ?? '']);

        const { rows: linked } = await client.query<{ total: string }>(
          `SELECT count(*) AS total FROM validation_issues v
           JOIN staging_rows s ON s.id = v.staging_row_id
           JOIN import_batches b ON b.id = s.batch_id AND b.id = v.batch_id`,
        );
        expect(linked[0].total).toBe('1');
        await expect(client.query(
          `INSERT INTO staging_rows (batch_id, row_number, raw_payload)
           VALUES ('49999999-0000-4000-8000-000000000000', 1, '{}')`,
        )).rejects.toMatchObject({ code: '23503' });
        await expect(client.query(
          `INSERT INTO import_batches (warehouse_id, kind, mode, file_name, file_size_bytes)
           VALUES ('${UJI_WAREHOUSE}', 'INBOUND_REFERENCE', 'UJI', 'UJI-x.csv', 1)`,
        )).rejects.toMatchObject({ code: '23514' });

        reports.length = 0;
        await runMigrations(client, migrations, log);
        expect(reports).toEqual([]);
        const { rows: again } = await client.query<{ id: string; kind: string }>(
          'SELECT id, kind FROM import_batches ORDER BY id',
        );
        expect(again).toEqual(rows);
      });
    });
  });

  it('menjaga fakta legacy saat upgrade 018 → 019 → 020 → 021 → 022 → 023', async () => {
    await committed(async () => {
      const migrations = await readMigrations(`${databaseDir}migrations`);
      const advance = async (version: number, expected: string[]) => {
        const reports: string[] = [];
        await runMigrations(client, migrations.filter(({ filename }: { filename: string }) =>
          Number(filename.slice(0, 3)) <= version), (message: string) => reports.push(message));
        expect(reports.map((message) => message.slice(8, 11))).toEqual(expected);
      };
      await advance(18, Array.from({ length: 18 }, (_, index) => String(index + 1).padStart(3, '0')));
      for (const name of sqlFileNames('seeds')) await client.query(sql('seeds', name));
      await client.query(`
        INSERT INTO users (username,password_hash,full_name,role) VALUES ('legacy-fixture','disabled-fixture','Legacy fixture','WAREHOUSE');
        INSERT INTO idempotency_records (actor_id,idempotency_key,action_type,status,response_payload,expires_at)
          SELECT id,'legacy-fixture','COMMIT','COMPLETED','{"retained":true}',CURRENT_TIMESTAMP+INTERVAL '1 day'
          FROM users WHERE username='legacy-fixture';`);
      const projection = async (table: string) => (await client.query(
        `SELECT to_jsonb(t) AS fact FROM ${table} t ORDER BY id`,
      )).rows.map(({ fact }) => fact);
      const legacyKey = await projection('idempotency_records');
      await advance(19, ['019']);
      expect(await projection('idempotency_records')).toEqual(legacyKey.map((fact) => ({
        ...fact, mode: null, warehouse_id: null, request_hash: null,
      })));

      await client.query(`
        WITH fixture_cutoff AS (
          INSERT INTO cutoff_contexts (warehouse_id,cutoff_date,cutoff_time,mode,status)
          VALUES ('${UJI_WAREHOUSE}','2026-10-01','23:59','UJI','SIMULATED') RETURNING id,warehouse_id,mode
        )
        INSERT INTO import_batches (warehouse_id,kind,mode,status,cutoff_id,file_name,file_size_bytes)
          SELECT warehouse_id, k, mode, 'COMMITTED', id, k || '.csv', 1
          FROM fixture_cutoff CROSS JOIN (VALUES ('STOCK'),('COUNT'),('EXPECTED'),('RECEIVING')) AS kinds(k);
        INSERT INTO staging_rows (batch_id,row_number,raw_payload)
          SELECT id,n,'{}' FROM import_batches CROSS JOIN (VALUES (1),(2)) AS row_ids(n);
        INSERT INTO stock_snapshots (batch_id,cutoff_id) SELECT id,cutoff_id FROM import_batches WHERE kind='STOCK';
        INSERT INTO count_sessions (batch_id,cutoff_id) SELECT id,cutoff_id FROM import_batches WHERE kind='COUNT';
        INSERT INTO stock_lines (snapshot_id,material_id,uom,system_quantity,source_row_id)
          SELECT s.id,m.id,'KG',10,r.id FROM stock_snapshots s JOIN staging_rows r ON r.batch_id=s.batch_id
          CROSS JOIN materials m WHERE r.row_number=1 AND m.code='UJI-MAT-01';
        INSERT INTO count_lines (session_id,material_id,uom,is_counted,physical_quantity,source_row_id)
          SELECT s.id,m.id,CASE r.row_number WHEN 1 THEN 'KG' ELSE 'PCS' END,true,8,r.id
          FROM count_sessions s JOIN staging_rows r ON r.batch_id=s.batch_id CROSS JOIN materials m
          WHERE m.code='UJI-MAT-01';
        INSERT INTO inbound_references (warehouse_id,mode,source_ref,material_id,supplier_id,uom,requested_date,expected_quantity,source_row_id)
          SELECT b.warehouse_id,b.mode,'LEGACY-LINE',m.id,s.id,'KG','2026-10-01',10,r.id
          FROM import_batches b JOIN staging_rows r ON r.batch_id=b.id CROSS JOIN materials m CROSS JOIN suppliers s
          WHERE b.kind='EXPECTED' AND r.row_number=1 AND m.code='UJI-MAT-01' AND s.code='UJI-SUP-01';
        INSERT INTO receiving_events (inbound_id,event_ref,received_quantity,uom,received_at,is_closing,closing_reference,source_row_id)
          SELECT i.id,'LEGACY-RECEIPT-' || r.row_number,4,'KG',
            '2026-10-01T10:00:00Z'::timestamptz + r.row_number * interval '1 hour',
            r.row_number=1,CASE r.row_number WHEN 1 THEN 'LEGACY-CLOSE' END,r.id
          FROM inbound_references i CROSS JOIN import_batches b JOIN staging_rows r ON r.batch_id=b.id WHERE b.kind='RECEIVING';
        INSERT INTO reconciliation_runs (stock_snapshot_id,count_session_id,created_by,rule_version)
          SELECT s.id,c.id,u.id,'LEGACY' FROM stock_snapshots s CROSS JOIN count_sessions c CROSS JOIN users u
          WHERE u.username='legacy-fixture';
        INSERT INTO reconciliation_lines (run_id,material_id,stock_line_id,count_line_id,status,variance)
          SELECT r.id,s.material_id,s.id,c.id,'DISCREPANCY',-2
          FROM reconciliation_runs r CROSS JOIN stock_lines s CROSS JOIN count_lines c WHERE c.uom='KG';
        INSERT INTO evidence (stock_line_id,file_name,media_type,size_bytes,file_hash,private_storage_key,created_by)
          SELECT s.id,'legacy.pdf','application/pdf',1,repeat('a',64),uuid_generate_v4(),u.id
          FROM stock_lines s CROSS JOIN users u WHERE u.username='legacy-fixture';
        INSERT INTO audit_events(warehouse_id,mode,batch_id,action,outcome,correlation_id)
          VALUES ('${UJI_WAREHOUSE}','UJI',uuid_generate_v4(),'import.commit','SUCCESS',uuid_generate_v4());`);
      const counts = await projection('count_lines');
      const receipts = await projection('receiving_events');
      const runs = await projection('reconciliation_runs');
      const lines = await projection('reconciliation_lines');
      const evidence = await projection('evidence');
      const audit = await projection('audit_events');
      expect(counts).toHaveLength(2);
      expect(receipts).toHaveLength(2);
      for (const facts of [legacyKey, runs, lines, evidence, audit]) expect(facts).toHaveLength(1);

      await advance(20, ['020']);
      await advance(21, ['021']);
      expect(await projection('receiving_events')).toEqual(receipts.map((fact) => ({
        ...fact, supersedes_receiving_id: null, correction_event_at: null,
      })));
      await advance(22, ['022']);
      expect(await projection('count_lines')).toEqual(counts);
      expect(await projection('reconciliation_runs')).toEqual(runs.map((fact) => ({
        ...fact, pair_fingerprint: null, pair_context: null, result_summary: null, writer_xid: null,
      })));
      expect(await projection('reconciliation_lines')).toEqual(lines.map((fact) => ({ ...fact, reason: null })));
      await advance(23, ['023']);
      expect(await projection('evidence')).toEqual(evidence.map((fact) => ({
        ...fact, storage_state: 'LEGACY_UNVERIFIED', verified_at: null,
      })));
      expect(await projection('audit_events')).toEqual(audit.map((fact) => ({
        ...fact, actor_kind: null, rules_version: null,
      })));
      expect((await client.query('SELECT event_id FROM audit_event_batches')).rows).toEqual([]);
      await advance(23, []);

      const registered = await readUjiV2Migrations(`${databaseDir}migrations`);
      const applied: string[] = [];
      const workflowEvidence = registered.at(-2)!;
      const governance = registered.at(-1)!;
      expect(workflowEvidence.filename).toBe('038_phase09r_workflow_evidence.sql');
      expect(governance.filename).toBe('039_phase09r2_management_oversight_governance.sql');
      await runMigrations(client,registered.slice(0,-2),(message: string)=>applied.push(message));
      expect(applied.map((message)=>message.slice(8,11))).toEqual(Array.from({length:13},(_,i)=>String(25+i).padStart(3,'0')));
      expect(await projection('receiving_events')).toEqual(receipts.map((fact)=>({...fact,supersedes_receiving_id:null,correction_event_at:null})));
      const evidenceV2=await projection('evidence');
      expect(evidenceV2).toEqual(evidence.map((fact)=>({...fact,storage_state:'LEGACY_UNVERIFIED',verified_at:null,count_line_id:null,receipt_id:null})));
      applied.length=0;
      await runMigrations(client,registered.slice(0,-1),(message:string)=>applied.push(message));
      expect(applied).toEqual([`APPLIED ${workflowEvidence.filename}`]);
      expect(await projection('evidence')).toEqual(evidenceV2.map((fact)=>({...fact,supplier_case_id:null,recommendation_id:null})));

      await client.query(`
        INSERT INTO users (username,password_hash,full_name,role) VALUES
          ('legacy-maker','disabled-fixture','Legacy maker','MANAGEMENT'),
          ('legacy-checker','disabled-fixture','Legacy checker','MANAGEMENT');
        INSERT INTO user_warehouses(user_id,warehouse_id) SELECT id,'${UJI_WAREHOUSE}' FROM users WHERE username='legacy-maker';
        INSERT INTO account_permission_grants(user_id,warehouse_id,mode,permission)
          SELECT id,'${UJI_WAREHOUSE}','UJI','kpi.config.propose' FROM users WHERE username='legacy-maker';
        INSERT INTO supplier_kpi_policies(warehouse_id,mode,version,maker_id,effective_from,effective_until,target_score)
          SELECT '${UJI_WAREHOUSE}','UJI',1,id,'2026-10-01T00:00:00Z','2026-10-02T00:00:00Z',0.9 FROM users WHERE username='legacy-maker';
        INSERT INTO supplier_kpi_policy_decisions(warehouse_id,mode,policy_version,maker_id,checker_id,decision,reason)
          SELECT p.warehouse_id,p.mode,p.version,p.maker_id,u.id,'REJECTED','Alasan historis tetap tersimpan'
          FROM supplier_kpi_policies p CROSS JOIN users u WHERE p.version=1 AND u.username='legacy-checker';`);
      const decisions = async () => (await client.query('SELECT * FROM supplier_kpi_policy_decisions ORDER BY warehouse_id,mode,policy_version')).rows;
      const grants = async () => (await client.query('SELECT * FROM account_permission_grants ORDER BY user_id,warehouse_id,mode,permission')).rows;
      const policyBefore=await projection('supplier_kpi_policies');
      const decisionsBefore=await decisions();
      const grantsBefore=await grants();
      expect(policyBefore).toHaveLength(1);
      expect(decisionsBefore).toHaveLength(1);
      expect(grantsBefore).toContainEqual(expect.objectContaining({permission:'kpi.config.propose'}));
      applied.length=0;
      await runMigrations(client,registered,(message:string)=>applied.push(message));
      expect(applied).toEqual([`APPLIED ${governance.filename}`]);
      expect(await projection('supplier_kpi_policies')).toEqual(policyBefore.map((fact)=>({...fact,proposal_reason:null})));
      expect(await decisions()).toEqual(decisionsBefore);
      expect(await grants()).toEqual(grantsBefore);
      applied.length=0;
      await runMigrations(client,registered,(message:string)=>applied.push(message));
      expect(applied).toEqual([]);
    });
  });

  it('rolls back DDL plus journal on failure, retries, and rejects checksum drift', async () => {
    await committed(async () => {
      const filename = '001_failure_fixture.sql';
      const migration = { filename, sql: 'CREATE TABLE migration_probe (id int PRIMARY KEY); SELECT 1 / 0;' };
      const reports: string[] = [];
      const log = (message: string) => reports.push(message);
      await expect(runMigrations(client, [migration], log)).rejects.toMatchObject({
        cause: { code: '22012' },
      });
      expect(reports).toEqual([]);
      expect(await columns(client, 'migration_probe')).toEqual([]);
      expect((await client.query('SELECT filename FROM siris_schema_migrations')).rows).toEqual([]);
      const repaired = { ...migration, sql: 'CREATE TABLE migration_probe (id int PRIMARY KEY);' };
      await runMigrations(client, [repaired], log);
      expect(reports).toEqual([`APPLIED ${filename}`]);
      expect(await columns(client, 'migration_probe')).toEqual(['id']);
      await expect(runMigrations(client, [migration], log)).rejects.toThrow('Migration content drift detected');
      expect((await client.query('SELECT filename FROM siris_schema_migrations')).rows).toEqual([{ filename }]);
    });
  });

  describe('fail-closed pada kondisi tidak dikenal', () => {
    it('menolak kondisi parsial (import_type dan kind sama-sama ada) tanpa mengubah data', async () => {
      await isolated(async () => {
        await client.query(sql('migrations', '001_initial_schema.sql'));
        await client.query(sql('seeds', '001_initial_seed.sql'));
        const legacy = await insertLegacyBatches();
        await client.query('ALTER TABLE import_batches ADD COLUMN kind text');

        await expectSqlState(client, sql('migrations', '003_import_batches_kind.sql'), 'P0001');

        const { rows } = await client.query<{
          id: string;
          import_type: string;
          kind: string | null;
        }>('SELECT id, import_type, kind FROM import_batches ORDER BY id');
        for (const row of rows) {
          expect(row.import_type).toBe(legacy.get(row.id));
          expect(row.kind).toBeNull();
        }
      });
    });

    it('menolak kolom kind tanpa CHECK yang dikenal', async () => {
      await isolated(async () => {
        await client.query(
          `CREATE TABLE import_batches (id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), kind text NOT NULL)`,
        );
        await expectSqlState(client, sql('migrations', '003_import_batches_kind.sql'), 'P0001');
      });
    });

    it('menolak kind dengan CHECK yang salah, tipe/nullability berbeda, atau CHECK belum tervalidasi', async () => {
      for (const [shape, statements] of Object.entries(WRONG_KIND_SHAPES)) {
        await isolated(async () => {
          for (const statement of statements) await client.query(statement);
          await client.query("INSERT INTO import_batches (kind) VALUES ('EXPECTED')");
          await expectSqlState(client, sql('migrations', '003_import_batches_kind.sql'), 'P0001').catch(
            (error: Error) => {
              throw new Error(`${shape}: ${error.message}`);
            },
          );
        });
      }
    });

    it('menolak CHECK gabungan pada import_type di schema lama dan mempertahankan aturan kolom lain', async () => {
      await isolated(async () => {
        await client.query(sql('migrations', '001_initial_schema.sql'));
        await client.query(sql('seeds', '001_initial_seed.sql'));
        const legacy = await insertLegacyBatches();
        await client.query(
          `ALTER TABLE import_batches
             DROP CONSTRAINT import_batches_import_type_check,
             ADD CONSTRAINT ck_import_batches_type_and_size
               CHECK (import_type IN ${LEGACY_VALUES} AND file_size_bytes > 0)`,
        );

        await expectSqlState(client, sql('migrations', '003_import_batches_kind.sql'), 'P0001');

        expect(await columns(client, 'import_batches')).toContain('import_type');
        const { rows } = await client.query<{ id: string; import_type: string }>(
          'SELECT id, import_type FROM import_batches ORDER BY id',
        );
        for (const row of rows) expect(row.import_type).toBe(legacy.get(row.id));
        // Aturan file_size_bytes > 0 di dalam CHECK gabungan tetap berlaku.
        await expectSqlState(
          client,
          `INSERT INTO import_batches (warehouse_id, import_type, mode, file_name, file_size_bytes)
           VALUES ('${UJI_WAREHOUSE}', 'STOCK', 'UJI', 'UJI-size.csv', 0)`,
          '23514',
        );
      });
    });

    it('penolakan tanpa savepoint (autocommit) tidak mengubah data maupun constraint', async () => {
      const legacySchema = async () => {
        await client.query(sql('migrations', '001_initial_schema.sql'));
        await client.query(sql('seeds', '001_initial_seed.sql'));
        await insertLegacyBatches();
      };
      const rejectedShapes: Record<string, () => Promise<void>> = {
        'parsial: import_type dan kind sama-sama ada': async () => {
          await legacySchema();
          await client.query('ALTER TABLE import_batches ADD COLUMN kind text');
        },
        'schema lama dengan CHECK gabungan pada import_type': async () => {
          await legacySchema();
          await client.query(
            `ALTER TABLE import_batches
               DROP CONSTRAINT import_batches_import_type_check,
               ADD CONSTRAINT ck_import_batches_type_and_size
                 CHECK (import_type IN ${LEGACY_VALUES} AND file_size_bytes > 0)`,
          );
        },
        'schema lama dengan CHECK tambahan pada import_type': async () => {
          await legacySchema();
          await client.query(
            "ALTER TABLE import_batches ADD CONSTRAINT ck_extra_type CHECK (import_type <> 'STOCK' OR row_count >= 0)",
          );
        },
      };
      for (const [shape, statements] of Object.entries(WRONG_KIND_SHAPES)) {
        rejectedShapes[shape] = async () => {
          for (const statement of statements) await client.query(statement);
          await client.query("INSERT INTO import_batches (kind) VALUES ('EXPECTED')");
        };
      }

      for (const [shape, setup] of Object.entries(rejectedShapes)) {
        await committed(async () => {
          await setup();
          const before = await importBatchesState();

          let code: string | undefined;
          try {
            await client.query(sql('migrations', '003_import_batches_kind.sql'));
          } catch (error) {
            code = (error as { code?: string }).code;
          }

          expect(code, shape).toBe('P0001');
          expect(await importBatchesState(), shape).toEqual(before);
          const { rows } = await client.query<{ leftover: string | null }>(
            "SELECT to_regclass('pg_temp.srs44_003_reference')::text AS leftover",
          );
          expect(rows[0].leftover, shape).toBeNull();
        });
      }
    });

    it('menolak bentuk audit_events lineage lain sebelum migrasi lanjut', async () => {
      await isolated(async () => {
        await client.query('CREATE TABLE audit_events (id UUID PRIMARY KEY, source_row_id UUID)');
        await expectSqlState(client, sql('migrations', '014_audit_schema_guard.sql'), 'P0001');
        await client.query('SAVEPOINT guard_message');
        try {
          await client.query(sql('migrations', '014_audit_schema_guard.sql'));
        } catch (error) {
          expect((error as Error).message).toContain('AUDIT_GUARD');
        } finally {
          await client.query('ROLLBACK TO SAVEPOINT guard_message');
        }
      });
    });

    it('menolak bila tabel import_batches belum ada', async () => {
      await isolated(async () => {
        // Hanya schema sementara, agar tabel pada schema public tidak ikut terbaca.
        const { rows } = await client.query<{ schema: string }>(
          'SELECT current_schema() AS schema',
        );
        await client.query(`SET LOCAL search_path TO ${rows[0].schema}`);
        await expectSqlState(client, sql('migrations', '003_import_batches_kind.sql'), 'P0001');
      });
    });
  });
});

describe.skipIf(!runtimeUrl)('SRS-44 role runtime database bukan superuser', () => {
  const client = new pg.Client({ connectionString: runtimeUrl });

  beforeAll(async () => {
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  it('tidak memiliki atribut superuser, createdb, atau createrole', async () => {
    const { rows } = await client.query<{
      rolsuper: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
    }>('SELECT rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = current_user');
    expect(rows[0]).toEqual({ rolsuper: false, rolcreatedb: false, rolcreaterole: false });
  });

  it('tidak dapat membuat objek pada schema public', async () => {
    const { rows } = await client.query<{ allowed: boolean }>(
      "SELECT has_schema_privilege(current_user, 'public', 'CREATE') AS allowed",
    );
    expect(rows[0].allowed).toBe(false);
  });

  it('tidak dapat membaca atau menulis migration journal sebagai role aplikasi', async () => {
    const { rows } = await client.query<{ allowed: boolean }>(
      "SELECT has_table_privilege(current_user, 'public.siris_schema_migrations', 'SELECT,INSERT,UPDATE,DELETE') AS allowed",
    );
    expect(rows[0].allowed).toBe(false);
  });
});

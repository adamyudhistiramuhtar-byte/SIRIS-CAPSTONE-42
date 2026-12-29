import { open } from 'node:fs/promises';

const maxBytes = 8 * 1024 * 1024;
const importKinds = new Set(['EXPECTED', 'COMMITMENT', 'RECEIVING', 'STOCK', 'COUNT']);
const identifierFields = ['source_ref', 'inbound_source_ref', 'supplier_code', 'material_code', 'event_ref',
  'closing_reference', 'supersedes_event_ref', 'movement_ref', 'work_order_ref'];

async function readJson(path) {
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size < 1 || info.size > maxBytes) throw new Error();
    const bytes = Buffer.alloc(info.size + 1);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== info.size) throw new Error();
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytesRead)));
  } finally {
    await file.close();
  }
}

function isReference(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 &&
    value === value.trim() && !/[\x00-\x1f\x7f]/.test(value);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function main() {
  const [fixturePath, supplierMapPath, extra] = process.argv.slice(2);
  if (!fixturePath || extra !== undefined) throw new Error();
  const fixture = await readJson(fixturePath);
  if (!isObject(fixture) || fixture.contract_version !== 'proposed-0.1' || !importKinds.has(fixture.kind) ||
      fixture.metadata?.mode !== 'UJI' || fixture.metadata?.kind !== fixture.kind || !Array.isArray(fixture.rows) || !fixture.rows.length) {
    throw new Error();
  }

  const supplierMap = supplierMapPath ? await readJson(supplierMapPath) : [];
  if (!Array.isArray(supplierMap)) throw new Error();
  const mapping = new Map();
  for (const entry of supplierMap) {
    if (!isObject(entry) || Object.keys(entry).length !== 2 || !isReference(entry.source) || !isReference(entry.supplier_code)) throw new Error();
    const targets = mapping.get(entry.source) ?? new Set();
    targets.add(entry.supplier_code);
    mapping.set(entry.source, targets);
  }

  const report = { mode: 'UJI', kind: fixture.kind, rows: fixture.rows.length, rows_with_raw: 0, invalid_rows: 0,
    identifier_fields: 0, invalid_identifiers: 0, supplier_matched: 0, supplier_unmatched: 0, supplier_ambiguous: 0 };
  for (const row of fixture.rows) {
    if (!isObject(row) || !isObject(row.normalized) || !Number.isSafeInteger(row.row_number) || row.row_number < 1 || row.row_number > 2_147_483_647) {
      report.invalid_rows++;
      continue;
    }
    if (Object.hasOwn(row, 'raw')) report.rows_with_raw++;
    for (const field of identifierFields) {
      const value = row.normalized[field];
      if (value === null || value === undefined) continue;
      report.identifier_fields++;
      if (!isReference(value)) report.invalid_identifiers++;
    }
    const supplier = row.normalized.supplier_code;
    if (!isReference(supplier)) continue;
    const size = mapping.get(supplier)?.size ?? 0;
    if (size === 1) report.supplier_matched++;
    else if (size === 0) report.supplier_unmatched++;
    else report.supplier_ambiguous++;
  }
  process.stdout.write(`${JSON.stringify(report)}\n`);
}

try {
  await main();
} catch {
  process.stderr.write('Dry-run gagal. Gunakan fixture JSON UJI dan, bila tersedia, pemetaan supplier JSON yang sesuai kontrak.\n');
  process.exitCode = 1;
}

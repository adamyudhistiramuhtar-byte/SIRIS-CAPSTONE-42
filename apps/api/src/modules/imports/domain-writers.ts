import { readInventoryBasis } from '../inventory/inventory-basis.js';
import type { PoolClient } from 'pg';
import { parseQuantity } from '../../shared/quantity.js';
import { AppError, ConflictError } from '../../errors/app-error.js';
import type { DomainCommitContext, DomainCommitWriter } from './domain-commit.js';
import type { ImportKind } from './staging-contract.js';
import {
  PostgresImportStagingRepository,
  type StoredValidationRow,
} from './import-staging.repository.js';

function invalidMetadata(message: string): AppError {
  return new AppError(422, 'INVALID_METADATA', message);
}

function stateConflict(message: string): ConflictError {
  return new ConflictError(message, 'STATE_CONFLICT');
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw invalidMetadata(`Field ${field} wajib berupa teks tidak kosong.`);
  }
  return value;
}

function requiredDecimal(value: unknown, field: string): string {
  if (typeof value !== 'string' || /^-?0[0-9]/.test(value) || parseQuantity(value) === null) {
    throw invalidMetadata(`Field ${field} wajib berupa desimal yang valid.`);
  }
  return value;
}

async function readRows(client: PoolClient, context: DomainCommitContext): Promise<StoredValidationRow[]> {
  return [...(context.rows ?? await PostgresImportStagingRepository.readRows(client, context.batch.batch_id))];
}

async function resolveMaterialId(client: PoolClient, code: string, mode: 'UJI'): Promise<string> {
  const result = await client.query<{ id: string }>(
    'SELECT id::text AS id FROM materials WHERE code = $1 AND mode = $2',
    [code, mode],
  );
  const material = result.rows[0];
  if (!material) throw invalidMetadata(`Material ${code} tidak ditemukan pada master UJI.`);
  return material.id;
}

async function resolveSupplier(client: PoolClient, code: string, mode: 'UJI'): Promise<{ id: string; name: string }> {
  const result = await client.query<{ id: string; name: string }>(
    'SELECT id::text AS id, name FROM suppliers WHERE code = $1 AND mode = $2',
    [code, mode],
  );
  const supplier = result.rows[0];
  if (!supplier) throw invalidMetadata(`Supplier ${code} tidak ditemukan pada master UJI.`);
  return supplier;
}

async function resolveInboundId(
  client: PoolClient,
  warehouseId: string,
  sourceRef: string,
): Promise<string> {
  const result = await client.query<{ id: string }>(
    'SELECT id::text AS id FROM inbound_references WHERE warehouse_id = $1 AND mode = $2 AND source_ref = $3',
    [warehouseId, 'UJI', sourceRef],
  );
  const inbound = result.rows[0];
  if (!inbound) {
    throw stateConflict(`Referensi inbound ${sourceRef} belum di-commit untuk gudang ini.`);
  }
  return inbound.id;
}

async function writeExpected(client: PoolClient, context: DomainCommitContext): Promise<void> {
  for (const row of await readRows(client, context)) {
    const normalized = row.normalized as Record<string, unknown>;
    const sourceRef = requiredString(normalized.source_ref, 'source_ref');
    const materialCode = requiredString(normalized.material_code, 'material_code');
    const supplierCode = requiredString(normalized.supplier_code, 'supplier_code');
    const uom = requiredString(normalized.uom, 'uom');
    const requestedDate = requiredString(normalized.requested_date, 'requested_date');
    const expectedQuantity = requiredDecimal(normalized.expected_quantity, 'expected_quantity');
    if (expectedQuantity.startsWith('-')) {
      throw stateConflict(`Kuantitas EXPECTED ${sourceRef} tidak boleh negatif.`);
    }
    const materialId = await resolveMaterialId(client, materialCode, 'UJI');
    const supplier = await resolveSupplier(client, supplierCode, 'UJI');
    try {
      await client.query(
        `INSERT INTO inbound_references
           (warehouse_id, mode, source_ref, material_id, supplier_id, uom,
            requested_date, expected_quantity, source_row_id, material_code_at_import,
            supplier_code_at_import, supplier_name_at_import, release_date)
         VALUES ($1, 'UJI', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [context.batch.warehouse_id, sourceRef, materialId, supplier.id, uom,
          requestedDate, expectedQuantity, row.id, materialCode, supplierCode, supplier.name ?? null,
          normalized.release_date ?? null],
      );
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw stateConflict(`Referensi inbound ${sourceRef} duplikat dalam satu batch.`);
      }
      throw error;
    }
  }
}

async function writeCommitment(client: PoolClient, context: DomainCommitContext): Promise<void> {
  const seenInitial = new Set<string>();
  for (const row of await readRows(client, context)) {
    const normalized = row.normalized as Record<string, unknown>;
    const inboundSourceRef = requiredString(normalized.inbound_source_ref, 'inbound_source_ref');
    const eventRef = requiredString(normalized.event_ref, 'event_ref');
    const eventType = requiredString(normalized.event_type, 'event_type');
    const promisedDate = requiredString(normalized.promised_date, 'promised_date');
    const eventAt = requiredString(normalized.event_at, 'event_at');
    if (eventType !== 'INITIAL' && eventType !== 'CHANGE') {
      throw invalidMetadata(`event_type ${eventType} tidak dikenal.`);
    }
    const inboundId = await resolveInboundId(client, context.batch.warehouse_id, inboundSourceRef);
    if (eventType === 'CHANGE' && !seenInitial.has(inboundId)) {
      const initial = await client.query(
        "SELECT 1 FROM commitment_events WHERE inbound_id = $1 AND event_type = 'INITIAL'",
        [inboundId],
      );
      if (!initial.rowCount) {
        throw stateConflict(`Event CHANGE ${eventRef} membutuhkan INITIAL untuk inbound yang sama.`);
      }
    }
    try {
      await client.query(
        `INSERT INTO commitment_events
           (inbound_id, event_ref, event_type, promised_date, event_at, source_row_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [inboundId, eventRef, eventType, promisedDate, eventAt, row.id],
      );
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw stateConflict(`Event komitmen ${eventRef} duplikat atau INITIAL ganda.`);
      }
      if ((error as { code?: string }).code === '23514') throw stateConflict('Lifecycle inbound menolak event komitmen.');
      throw error;
    }
    if (eventType === 'INITIAL') seenInitial.add(inboundId);
  }
}

async function writeReceiving(client: PoolClient, context: DomainCommitContext): Promise<void> {
  const closedInBatch = new Set<string>();
  for (const row of await readRows(client, context)) {
    const normalized = row.normalized as Record<string, unknown>;
    const inboundSourceRef = requiredString(normalized.inbound_source_ref, 'inbound_source_ref');
    const eventRef = requiredString(normalized.event_ref, 'event_ref');
    const receivedQuantity = requiredDecimal(normalized.received_quantity, 'received_quantity');
    const uom = requiredString(normalized.uom, 'uom');
    const receivedAt = requiredString(normalized.received_at, 'received_at');
    const isClosing = normalized.is_closing;
    const closingReference = normalized.closing_reference;
    if (typeof isClosing !== 'boolean') throw invalidMetadata('Field is_closing wajib boolean.');
    if (isClosing && (typeof closingReference !== 'string' || closingReference.trim() === '')) {
      throw invalidMetadata('closing_reference wajib diisi bila is_closing=true.');
    }
    if (!isClosing && closingReference !== null && typeof closingReference !== 'string') {
      throw invalidMetadata('closing_reference harus null atau teks.');
    }
    if (receivedQuantity.startsWith('-')) {
      throw stateConflict(`Kuantitas RECEIVING ${eventRef} tidak boleh negatif.`);
    }
    const inboundId = await resolveInboundId(client, context.batch.warehouse_id, inboundSourceRef);
    if (closedInBatch.has(inboundId)) {
      throw stateConflict(`Inbound ${inboundSourceRef} sudah ditutup dalam batch ini.`);
    }
    const closing = await client.query('SELECT 1 FROM receiving_events WHERE inbound_id = $1 AND is_closing', [inboundId]);
    if (closing.rowCount) {
      throw stateConflict(`Inbound ${inboundSourceRef} sudah ditutup; koreksi belum diizinkan (OD-06).`);
    }
    let supersedesId: string | null = null;
    if (normalized.supersedes_event_ref) {
      const target = await client.query<{ id: string }>(
        'SELECT id::text FROM receiving_events WHERE inbound_id=$1 AND event_ref=$2',
        [inboundId, normalized.supersedes_event_ref],
      );
      if (!target.rows[0]) throw stateConflict('Target koreksi tidak ditemukan pada inbound ini.');
      supersedesId = target.rows[0].id;
    }
    try {
      await client.query(
        `INSERT INTO receiving_events
           (inbound_id, event_ref, received_quantity, uom, received_at, is_closing,
            closing_reference, source_row_id, supersedes_receiving_id, correction_event_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [inboundId, eventRef, receivedQuantity, uom, receivedAt, isClosing,
          isClosing ? closingReference : null, row.id, supersedesId, normalized.correction_event_at ?? null],
      );
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw stateConflict(`Event penerimaan ${eventRef} duplikat atau closing ganda.`);
      }
      if (['23514', '23503'].includes((error as { code?: string }).code ?? '')) {
        throw stateConflict('Lifecycle inbound menolak receipt, koreksi, atau closing.');
      }
      throw error;
    }
    if (isClosing) closedInBatch.add(inboundId);
  }
}

async function writeStock(client: PoolClient, context: DomainCommitContext): Promise<void> {
  const cutoffId = context.batch.cutoff_id;
  if (!cutoffId) throw stateConflict('Batch STOCK tidak memiliki cutoff UJI.');
  const snapshot = await client.query<{ id: string }>(
    'INSERT INTO stock_snapshots (batch_id, cutoff_id) VALUES ($1, $2) RETURNING id::text AS id',
    [context.batch.batch_id, cutoffId],
  );
  const snapshotId = snapshot.rows[0]?.id;
  if (!snapshotId) throw invalidMetadata('Snapshot stok gagal dibuat.');
  const seen = new Set<string>();
  for (const row of await readRows(client, context)) {
    const normalized = row.normalized as Record<string, unknown>;
    const materialCode = requiredString(normalized.material_code, 'material_code');
    const uom = requiredString(normalized.uom, 'uom');
    const systemQuantity = requiredDecimal(normalized.system_quantity, 'system_quantity');
    const materialId = await resolveMaterialId(client, materialCode, 'UJI');
    if (seen.has(materialId)) throw stateConflict(`Baris stok ${materialCode}/${uom} duplikat.`);
    seen.add(materialId);
    const availableQuantity = normalized.available_quantity == null ? null
      : requiredDecimal(normalized.available_quantity, 'available_quantity');
    await client.query(
      `INSERT INTO stock_lines (snapshot_id, material_id, uom, system_quantity, source_row_id, available_quantity)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [snapshotId, materialId, uom, systemQuantity, row.id, availableQuantity],
    );
  }
}

async function writeCount(client: PoolClient, context: DomainCommitContext): Promise<void> {
  const cutoffId = context.batch.cutoff_id;
  if (!cutoffId) throw stateConflict('Batch COUNT tidak memiliki cutoff UJI.');
  const plannedCodes = readInventoryBasis(context.batch.metadata, 'COUNT')?.planned_material_codes;
  const plannedIds = plannedCodes ? await Promise.all(plannedCodes.map((code) => resolveMaterialId(client, code, 'UJI'))) : null;
  const session = await client.query<{ id: string }>(
    'INSERT INTO count_sessions (batch_id, cutoff_id, planned_material_ids) VALUES ($1, $2, $3) RETURNING id::text AS id',
    [context.batch.batch_id, cutoffId, plannedIds],
  );
  const sessionId = session.rows[0]?.id;
  if (!sessionId) throw invalidMetadata('Sesi hitung gagal dibuat.');
  const seen = new Set<string>();
  for (const row of await readRows(client, context)) {
    const normalized = row.normalized as Record<string, unknown>;
    const materialCode = requiredString(normalized.material_code, 'material_code');
    const uom = requiredString(normalized.uom, 'uom');
    const isCounted = normalized.is_counted;
    const physicalQuantity = normalized.physical_quantity;
    if (typeof isCounted !== 'boolean') throw invalidMetadata('Field is_counted wajib boolean.');
    if (isCounted) {
      requiredDecimal(physicalQuantity, 'physical_quantity');
      if (typeof physicalQuantity === 'string' && physicalQuantity.startsWith('-')) {
        throw stateConflict(`Kuantitas fisik ${materialCode}/${uom} tidak boleh negatif.`);
      }
    } else if (physicalQuantity !== null) {
      throw invalidMetadata('physical_quantity wajib null bila is_counted=false.');
    }
    const materialId = await resolveMaterialId(client, materialCode, 'UJI');
    if (seen.has(materialId)) throw stateConflict(`Baris hitung ${materialCode}/${uom} duplikat.`);
    seen.add(materialId);
    await client.query(
      `INSERT INTO count_lines (session_id, material_id, uom, is_counted, physical_quantity, source_row_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [sessionId, materialId, uom, isCounted, isCounted ? physicalQuantity : null, row.id],
    );
  }
}

export const UJI_DOMAIN_COMMIT_WRITERS: Readonly<Record<ImportKind, DomainCommitWriter>> = {
  EXPECTED: { kind: 'EXPECTED', source: '012_uji_domain_commit_tables.sql:inbound_references', write: writeExpected },
  COMMITMENT: { kind: 'COMMITMENT', source: '012_uji_domain_commit_tables.sql:commitment_events', write: writeCommitment },
  RECEIVING: { kind: 'RECEIVING', source: '012_uji_domain_commit_tables.sql:receiving_events', write: writeReceiving },
  STOCK: { kind: 'STOCK', source: '012_uji_domain_commit_tables.sql:stock_snapshots', write: writeStock },
  COUNT: { kind: 'COUNT', source: '012_uji_domain_commit_tables.sql:count_sessions', write: writeCount },
};

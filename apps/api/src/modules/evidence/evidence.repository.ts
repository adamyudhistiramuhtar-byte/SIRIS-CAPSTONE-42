import type { Pool, PoolClient } from 'pg';
import type { AuthActor } from '../../auth/auth.types.js';
import { NotFoundError } from '../../errors/app-error.js';
import { safeEvidenceFilename, type EvidenceMime } from './evidence-policy.js';

export const evidenceScopeJoins = `
    JOIN stock_lines l ON l.id=e.stock_line_id
    JOIN stock_snapshots s ON s.id=l.snapshot_id
    JOIN import_batches b ON b.id=s.batch_id AND b.cutoff_id=s.cutoff_id AND b.kind='STOCK' AND b.status='COMMITTED'
    JOIN cutoff_contexts c ON c.id=s.cutoff_id AND c.warehouse_id=b.warehouse_id AND c.mode=b.mode
    JOIN materials m ON m.id=l.material_id AND m.mode=b.mode`;

export interface EvidenceTargetRecord {
  warehouse_id: string;
  batch_id: string;
  snapshot_id: string;
}
export type EvidenceTargetKind = 'STOCK' | 'COUNT' | 'RECEIPT';

export interface EvidenceRecord extends Omit<EvidenceTargetRecord, 'batch_id'> {
  id: string;
  batch_id: string | null;
  stock_line_id: string | null;
  count_line_id?: string | null;
  receipt_id?: string | null;
  file_name: string;
  media_type: EvidenceMime;
  size_bytes: string;
  file_hash: string;
  private_storage_key: string;
  storage_state: 'LEGACY_UNVERIFIED' | 'PENDING_FINALIZE' | 'READY' | 'FAILED';
  verified_at: Date | null;
}

export function evidenceDto(row: EvidenceRecord) {
  return {
    evidence_id: row.id, stock_line_id: row.stock_line_id, count_line_id: row.count_line_id ?? null,
    receipt_id: row.receipt_id ?? null, source_batch_id: row.batch_id, file_name: safeEvidenceFilename(row.file_name, row.media_type),
    size_bytes: Number(row.size_bytes), media_type: row.media_type, status: row.storage_state,
    warehouse_id: row.warehouse_id, stock_batch_id: row.stock_line_id ? row.batch_id : null,
    snapshot_id: row.stock_line_id ? row.snapshot_id : null,
    verified_at: row.verified_at instanceof Date ? row.verified_at.toISOString() : null,
  };
}

export function evidenceWarehouseIds(actor: AuthActor) {
  return actor.warehouses.map(({ id }) => id);
}

export async function findEvidenceTarget(db: Pool | PoolClient, id: string, actor: AuthActor,
  kind: EvidenceTargetKind = 'STOCK'): Promise<EvidenceTargetRecord> {
  if (kind !== 'STOCK') {
    const { rows: [schema] } = await db.query<{ available: boolean }>(
      "SELECT to_regclass('uji_evidence_target_scope') IS NOT NULL AS available",
    );
    if (!schema?.available) throw new NotFoundError('Target evidence UJI belum tersedia.');
    const { rows: [target] } = await db.query<EvidenceTargetRecord>(
      `SELECT warehouse_id::text,batch_id::text,parent_id::text AS snapshot_id FROM uji_evidence_target_scope
       WHERE target_kind=$1 AND target_id=$2 AND warehouse_id=ANY($3::uuid[])`, [kind, id, evidenceWarehouseIds(actor)],
    );
    if (!target) throw new NotFoundError('Target evidence UJI tidak ditemukan.');
    return target;
  }
  const { rows: [target] } = await db.query<EvidenceTargetRecord>(
    `SELECT b.warehouse_id::text,b.id::text AS batch_id,s.id::text AS snapshot_id
     FROM stock_lines l JOIN stock_snapshots s ON s.id=l.snapshot_id
     JOIN import_batches b ON b.id=s.batch_id AND b.cutoff_id=s.cutoff_id
     JOIN cutoff_contexts c ON c.id=s.cutoff_id AND c.warehouse_id=b.warehouse_id AND c.mode=b.mode
     JOIN staging_rows sr ON sr.id=l.source_row_id AND sr.batch_id=b.id
     JOIN materials m ON m.id=l.material_id AND m.mode=b.mode
     WHERE l.id=$1 AND b.warehouse_id=ANY($2::uuid[]) AND b.mode='UJI' AND b.kind='STOCK' AND b.status='COMMITTED'`,
    [id, evidenceWarehouseIds(actor)],
  );
  if (!target) throw new NotFoundError('Baris stok UJI tidak ditemukan.');
  return target;
}

export async function readEvidence(db: Pool | PoolClient, id: string, actor: AuthActor): Promise<EvidenceRecord> {
  const { rows: [row] } = await db.query<EvidenceRecord>(
    `SELECT e.id::text,e.stock_line_id::text,e.file_name,e.media_type,e.size_bytes::text,e.file_hash,
       e.private_storage_key,e.storage_state,e.verified_at,b.warehouse_id::text,b.id::text AS batch_id,s.id::text AS snapshot_id
     FROM evidence e ${evidenceScopeJoins}
     WHERE e.id=$1 AND b.mode='UJI' AND b.warehouse_id=ANY($2::uuid[])`,
    [id, evidenceWarehouseIds(actor)],
  );
  if (row) return row;
  const { rows: [schema] } = await db.query<{ available: boolean }>(
    "SELECT to_regclass('uji_evidence_target_scope') IS NOT NULL AS available",
  );
  if (schema?.available) {
    const { rows: [other] } = await db.query<EvidenceRecord>(
      `SELECT e.id::text,e.stock_line_id::text,e.count_line_id::text,e.receipt_id::text,
              e.file_name,e.media_type,e.size_bytes::text,e.file_hash,e.private_storage_key,e.storage_state,e.verified_at,
              t.warehouse_id::text,t.batch_id::text,t.parent_id::text AS snapshot_id
       FROM evidence e JOIN uji_evidence_target_scope t ON (t.target_kind='COUNT' AND t.target_id=e.count_line_id)
         OR (t.target_kind='RECEIPT' AND t.target_id=e.receipt_id)
       WHERE e.id=$1 AND t.warehouse_id=ANY($2::uuid[])`, [id,evidenceWarehouseIds(actor)],
    );
    if (other) return other;
  }
  throw new NotFoundError('Evidence UJI tidak ditemukan.');
}

/** Kebijakan awal evidence UJI. Otorisasi dan target final harus dibuktikan oleh backend. */
export const MAX_EVIDENCE_BYTES = 5_242_880;
export type EvidenceMime = 'application/pdf' | 'image/jpeg' | 'image/png';
export type EvidenceRole = 'PURCHASING' | 'WAREHOUSE' | 'PRODUCTION' | 'MANAGEMENT';

const targetFields = ['stock_snapshot_id','count_session_id','receipt_id','supplier_case_id','recommendation_id'] as const;
type TargetField = typeof targetFields[number];
export type EvidenceTarget = {
  warehouse_id: string;
  mode: 'UJI' | 'ACTUAL';
} & { [Field in TargetField]: Record<Field, string> & Partial<Record<Exclude<TargetField, Field>, never>> }[TargetField];

export interface EvidenceActor {
  id: string;
  role: EvidenceRole;
  warehouse_ids: readonly string[];
}

export type EvidenceDecision =
  | { ok: true; mime: EvidenceMime }
  | { ok: false; code: 'ACCESS_DENIED' | 'INVALID_TARGET' | 'LIMIT_EXCEEDED' | 'INVALID_FILE' };

const signatures: ReadonlyArray<{ mime: EvidenceMime; bytes: readonly number[] }> = [
  { mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
];

/** Penerima wajib memberikan target final yang diperoleh dari repository berotorisasi. */
export function checkEvidenceUpload(
  actor: EvidenceActor,
  target: EvidenceTarget | null,
  declaredMime: string,
  content: Uint8Array,
  uploadAuthorized: boolean,
): EvidenceDecision {
  const access = checkEvidenceUploadAccess(actor, target, uploadAuthorized);
  if (!access.ok) return access;
  if (content.byteLength > MAX_EVIDENCE_BYTES) return { ok: false, code: 'LIMIT_EXCEEDED' };
  const signature = signatures.find((entry) =>
    entry.mime === declaredMime && entry.bytes.every((byte, index) => content[index] === byte),
  );
  if (!signature) return { ok: false, code: 'INVALID_FILE' };
  return { ok: true, mime: signature.mime };
}

/** Konteks actor dan keputusan izin diperoleh server dari sesi yang sah. */
export function checkEvidenceUploadAccess(
  actor: EvidenceActor,
  target: EvidenceTarget | null,
  uploadAuthorized: boolean,
): { ok: true } | { ok: false; code: 'INVALID_TARGET' | 'ACCESS_DENIED' } {
  if (!target || !target.warehouse_id) return { ok: false, code: 'INVALID_TARGET' };
  const fields = targetFields.filter((field) => Object.hasOwn(target, field));
  if (fields.length !== 1) return { ok: false, code: 'INVALID_TARGET' };
  const targetId = target[fields[0]];
  if (typeof targetId !== 'string' || targetId.trim().length === 0) return { ok: false, code: 'INVALID_TARGET' };
  const workflowTarget = fields[0] === 'supplier_case_id' || fields[0] === 'recommendation_id';
  const role = workflowTarget ? 'PURCHASING' : 'WAREHOUSE';
  if (!uploadAuthorized || actor.role !== role || target.mode !== 'UJI' || !actor.warehouse_ids.includes(target.warehouse_id)) {
    return { ok: false, code: 'ACCESS_DENIED' };
  }
  return { ok: true };
}

export function safeEvidenceFilename(name: string | null, media: EvidenceMime) {
  const leaf = name?.split(/[\\/]/).at(-1) ?? '';
  const stem = leaf.replace(/\.[^.]*$/, '').normalize('NFKC').replace(/[^a-zA-Z0-9 _.-]/g, '_')
    .trim().replace(/^\.+|\.+$/g, '').slice(0, 140) || 'evidence-uji';
  const extension = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png' }[media];
  return stem + extension;
}

/** Kebijakan awal evidence UJI. Otorisasi dan target final harus dibuktikan oleh backend. */
export const MAX_EVIDENCE_BYTES = 5_242_880;
export type EvidenceMime = 'application/pdf' | 'image/jpeg' | 'image/png';
export type EvidenceRole = 'PURCHASING' | 'WAREHOUSE' | 'PRODUCTION' | 'MANAGEMENT';

export type EvidenceTarget = {
  warehouse_id: string;
  mode: 'UJI' | 'ACTUAL';
} & (
  | { stock_snapshot_id: string; count_session_id?: never }
  | { stock_snapshot_id?: never; count_session_id: string }
);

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
  const hasStockSnapshot = Object.prototype.hasOwnProperty.call(target, 'stock_snapshot_id');
  const hasCountSession = Object.prototype.hasOwnProperty.call(target, 'count_session_id');
  if (hasStockSnapshot === hasCountSession) return { ok: false, code: 'INVALID_TARGET' };
  const targetId = hasStockSnapshot ? target.stock_snapshot_id : target.count_session_id;
  if (typeof targetId !== 'string' || targetId.trim().length === 0) return { ok: false, code: 'INVALID_TARGET' };
  if (!uploadAuthorized || actor.role !== 'WAREHOUSE' || target.mode !== 'UJI' || !actor.warehouse_ids.includes(target.warehouse_id)) {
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

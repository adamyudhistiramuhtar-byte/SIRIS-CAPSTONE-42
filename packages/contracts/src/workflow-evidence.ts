export type WorkflowEvidenceTarget = { case_id: string; recommendation_id?: never } |
  { case_id?: never; recommendation_id: string };

export type WorkflowEvidenceScope = { warehouse_id: string; mode: 'UJI' } & WorkflowEvidenceTarget;

export interface WorkflowEvidenceDto {
  evidence_id: string;
  file_name: string;
  media_type: 'application/pdf' | 'image/jpeg' | 'image/png';
  size_bytes: number;
  status: 'PENDING_FINALIZE' | 'READY' | 'FAILED';
  verified_at: string | null;
  created_at: string;
  warehouse_id: string;
  mode: 'UJI';
  case_id: string | null;
  recommendation_id: string | null;
  receipt_id: string | null;
}

export interface WorkflowEvidencePageDto {
  items: WorkflowEvidenceDto[];
  next_cursor: string | null;
}

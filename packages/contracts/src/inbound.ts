export interface InboundConditionDto {
  id: string;
  receipt_id: string;
  event_ref: string;
  inspection_ref: string;
  evidence_ref: string;
  inspected_at: string;
  inspected_quantity: string;
  good_quantity: string;
  damaged_quantity: string;
  uom: string;
  receipt_active: boolean;
}

export type InboundIssueCode = 'DELIVERY_DELAY' | 'QUANTITY_MISMATCH';

export interface InboundIssueLinkDto {
  issue: InboundIssueCode;
  inbound_id: string;
  warehouse_id: string;
  mode: 'UJI';
  case_id: string | null;
  case_state: string | null;
}

export interface InboundOrderDto {
  inbound_id: string;
  source_ref: string;
  po_ref: string | null;
  line_ref: string | null;
  material_code: string | null;
  material_name: string | null;
  material_name_basis: 'CURRENT_MASTER' | null;
  supplier_code: string | null;
  supplier_name: string | null;
  order_date: string | null;
  order_date_reason: 'SOURCE_FIELD_UNAVAILABLE' | null;
  requested_date: string;
  release_date: string | null;
  initial_promised_date: string | null;
  effective_promised_date: string | null;
  last_observed_receipt_at: string | null;
  closing_at: string | null;
  expected_quantity: string;
  observed_received_quantity: string | null;
  remaining_quantity: string | null;
  variance: string | null;
  uom: string;
  lifecycle: 'OPEN' | 'FINAL';
  quantity_status: 'NOT_COMPARABLE' | 'UNKNOWN' | 'PENDING' | 'SHORT' | 'OVER' | 'MATCH';
  open_overdue: boolean;
  final_issues: InboundIssueLinkDto[];
}

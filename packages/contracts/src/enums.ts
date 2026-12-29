/**
 * Domain enums dan tipe umum SIRIS.
 * Berdasarkan DOC-05, DOC-07, dan DOC-09.
 */

export type DataMode = 'ACTUAL' | 'UJI';

export const BUSINESS_USER_ROLES = ['PURCHASING', 'WAREHOUSE', 'PRODUCTION', 'MANAGEMENT'] as const;
export type UserRole = (typeof BUSINESS_USER_ROLES)[number];

export const IMPORT_KINDS = ['EXPECTED', 'COMMITMENT', 'RECEIVING', 'STOCK', 'COUNT'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export type ImportType =
  | 'INBOUND_REFERENCE'
  | 'SUPPLIER_COMMITMENT'
  | 'RECEIVING'
  | 'STOCK'
  | 'PHYSICAL_COUNT';

export type BatchStatus = 'STAGED' | 'VALIDATED' | 'COMMITTED' | 'CANCELLED';

export type ValidationSeverity = 'ERROR' | 'WARNING';

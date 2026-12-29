import { inboundInstantMicros } from './inbound-time.js';

export interface ReceiptRevision {
  occurrenceAt: string;
  correctionAt?: string | null;
  uom?: string;
  closing: boolean;
}

export function canReplaceReceipt(target: ReceiptRevision, replacement: ReceiptRevision): boolean {
  const targetOccurrence = inboundInstantMicros(target.occurrenceAt);
  const replacementOccurrence = inboundInstantMicros(replacement.occurrenceAt);
  const previous = inboundInstantMicros(target.correctionAt ?? target.occurrenceAt);
  const next = replacement.correctionAt ? inboundInstantMicros(replacement.correctionAt) : null;
  return !target.closing && !replacement.closing &&
    targetOccurrence !== null && targetOccurrence === replacementOccurrence &&
    previous !== null && next !== null && next > previous && target.uom === replacement.uom;
}

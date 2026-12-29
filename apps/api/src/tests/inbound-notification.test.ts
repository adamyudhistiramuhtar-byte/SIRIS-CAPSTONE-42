import { describe, expect, it } from 'vitest';
import { deriveInboundNotifications } from '../modules/notification/inbound-notification.routes.js';
import type { InboundExceptionInput } from '../modules/exception/inbound-exception.js';

const input: InboundExceptionInput = {
  inbound_id: 'i-1', requested_date: '2026-11-10', expected_quantity: '10.000000', expected_uom: 'KG', as_of: '2026-11-20',
  commitment_events: [{ event_ref: 'c-1', event_type: 'INITIAL', promised_date: '2026-11-11', event_at: '2026-11-10T08:00:00+07:00' }],
  receiving_events: [{ event_ref: 'r-1', received_quantity: '4.000000', uom: 'KG', received_at: '2026-11-15T09:00:00+07:00', is_closing: true, closing_reference: 'RCV-1' }],
};

describe('SRS-21 turunan notifikasi dari evaluasi exception', () => {
  it('menghasilkan notifikasi final yang deterministik dan berlabel CANDIDATE', () => {
    const first = deriveInboundNotifications([input], 'w-1', '2026-11-20');
    const second = deriveInboundNotifications([input], 'w-1', '2026-11-20');
    expect(first.map((item) => item.category).sort()).toEqual(['delivery_delay', 'quantity_mismatch']);
    expect(first).toEqual(second);
    expect(first.every((item) => item.data_status === 'CANDIDATE' && item.source === 'inbound.exception.evaluation')).toBe(true);
  });

  it('tidak menghasilkan notifikasi untuk inbound tanpa exception', () => {
    expect(deriveInboundNotifications([], 'w-1', '2026-11-20')).toEqual([]);
  });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  InvalidInboundExceptionInputError,
  evaluateInboundException,
  evaluateInboundExceptions,
  projectInboundException,
  summarizeInboundExceptions,
  summarizeOperationalFindings,
  type CommitmentEventInput,
  type InboundExceptionInput,
  type ReceivingEventInput,
} from '../modules/exception/inbound-exception.js';

interface FixtureInbound {
  inbound_id: string;
  source_ref: string;
  requested_date: string;
  expected_quantity: string;
  uom: string;
  commitment_events: CommitmentEventInput[];
  receiving_events: ReceivingEventInput[];
  expected: { is_final: boolean; final_exceptions: string[]; open_overdue: boolean };
}

const fixture = JSON.parse(
  readFileSync(
    new URL('../../../../database/fixtures/uji/exception.proposed-0.1.json', import.meta.url),
    'utf8',
  ),
) as {
  metadata: { warehouse_id: string; mode: string };
  reference_date: string;
  inbounds: FixtureInbound[];
  expected_summary: {
    total: number;
    final: number;
    open: number;
    delivery_delay: string[];
    quantity_mismatch: string[];
    open_overdue: string[];
  };
};

const toInput = (inbound: FixtureInbound): InboundExceptionInput => ({
  inbound_id: inbound.inbound_id,
  requested_date: inbound.requested_date,
  expected_quantity: inbound.expected_quantity,
  expected_uom: inbound.uom,
  commitment_events: inbound.commitment_events,
  receiving_events: inbound.receiving_events.map((event) => ({ ...event, uom: inbound.uom })),
  // The legacy fixture oracle includes final receipts through 20 November.
  as_of: '2026-11-20',
});

describe('SRS-20 fixture exception.proposed-0.1', () => {
  it('metadata fixture tetap UJI dan memiliki tanggal acuan', () => {
    expect(fixture.metadata).toMatchObject({
      warehouse_id: '00000000-0000-4000-8000-000000000001',
      mode: 'UJI',
    });
    expect(fixture.reference_date).toBe('2026-11-14');
    expect(fixture.inbounds.length).toBeGreaterThanOrEqual(9);
  });

  it('evaluasi tiap inbound sesuai expected fixture', () => {
    for (const inbound of fixture.inbounds) {
      const evaluation = evaluateInboundException(toInput(inbound));
      expect(
        {
          inbound_id: evaluation.inbound_id,
          is_final: evaluation.is_final,
          final_exceptions: evaluation.final_exceptions,
          open_overdue: evaluation.open_overdue,
        },
        `inbound ${inbound.source_ref}`,
      ).toEqual({
        inbound_id: inbound.inbound_id,
        is_final: inbound.expected.is_final,
        final_exceptions: inbound.expected.final_exceptions,
        open_overdue: inbound.expected.open_overdue,
      });
    }
  });

  it('ringkasan per kategori menghitung inbound unik (AC-11)', () => {
    const evaluations = evaluateInboundExceptions(fixture.inbounds.map(toInput));
    expect(summarizeInboundExceptions(evaluations)).toEqual(fixture.expected_summary);
  });

  it('mengecualikan penutup yang belum terlihat pada reference date fixture', () => {
    const evaluation = evaluateInboundException({ ...toInput(fixture.inbounds[3]), as_of: fixture.reference_date });
    expect(evaluation.is_final).toBe(false);
    expect(evaluation.final_exceptions).toEqual([]);
    expect(evaluation.diagnostics.total_received).toBe('0.000000');
  });

  it('proyeksi API-06 hanya memuat empat field response', () => {
    const evaluation = evaluateInboundException(toInput(fixture.inbounds[0]));
    expect(projectInboundException(evaluation)).toEqual({
      inbound_id: evaluation.inbound_id,
      is_final: evaluation.is_final,
      final_exceptions: evaluation.final_exceptions,
      open_overdue: evaluation.open_overdue,
    });
    expect(Object.keys(projectInboundException(evaluation)).sort()).toEqual([
      'final_exceptions',
      'inbound_id',
      'is_final',
      'open_overdue',
    ]);
  });
});

describe('SRS-20 aturan evaluasi: overdue terbuka terpisah dari exception final', () => {
  it('penerimaan parsial tidak menghasilkan exception final walau jumlah cocok (PVT-08)', () => {
    const evaluation = evaluateInboundException(toInput(fixture.inbounds[8]));
    expect(evaluation.is_final).toBe(false);
    expect(evaluation.final_exceptions).toEqual([]);
    expect(evaluation.open_overdue).toBe(true);
    expect(evaluation.diagnostics.total_received).toBe('10.000000');
  });

  it('penutup invalid tidak dihitung sebagai final dan tetap overdue terbuka (PVT-23)', () => {
    const evaluation = evaluateInboundException(toInput(fixture.inbounds[5]));
    expect(evaluation.is_final).toBe(false);
    expect(evaluation.final_exceptions).toEqual([]);
    expect(evaluation.open_overdue).toBe(true);
    expect(evaluation.diagnostics.invalid_closing_refs).toEqual(['UJI-RCV-EXC-008']);
  });

  it('janji terakhir yang sah menentukan delay (BR-INB-02)', () => {
    const evaluation = evaluateInboundException(toInput(fixture.inbounds[7]));
    expect(evaluation.is_final).toBe(true);
    expect(evaluation.final_exceptions).toEqual([]);
    expect(evaluation.diagnostics.promised_date).toBe('2026-11-20');
    expect(evaluation.diagnostics.closing_date).toBe('2026-11-15');
  });

  it('satu inbound dapat memiliki dua exception final sekaligus (AC-11)', () => {
    const evaluation = evaluateInboundException(toInput(fixture.inbounds[3]));
    expect(evaluation.is_final).toBe(true);
    expect(evaluation.final_exceptions).toEqual(['delivery delay', 'quantity mismatch']);
  });

  it('overdue terbuka hanya bila melewati requested_date (BR-INB-01 immutable)', () => {
    const notYetOverdue = evaluateInboundException(toInput(fixture.inbounds[6]));
    expect(notYetOverdue.is_final).toBe(false);
    expect(notYetOverdue.open_overdue).toBe(false);

    const onDueDate = evaluateInboundException({
      ...toInput(fixture.inbounds[6]),
      as_of: '2026-11-20',
    });
    expect(onDueDate.open_overdue).toBe(false);

    const afterDueDate = evaluateInboundException({
      ...toInput(fixture.inbounds[6]),
      as_of: '2026-11-21',
    });
    expect(afterDueDate.open_overdue).toBe(true);
  });

  it('diagnostics menandai ketergantungan keputusan OD-06', () => {
    const evaluation = evaluateInboundException(toInput(fixture.inbounds[0]));
    expect(evaluation.diagnostics.pending_decisions).toContain('OD-06');
  });
});

describe('SRS-20 validasi input evaluasi', () => {
  it('menolak requested_date yang bukan tanggal sah', () => {
    const input = toInput(fixture.inbounds[0]);
    expect(() => evaluateInboundException({ ...input, requested_date: '2026-02-30' })).toThrow(
      InvalidInboundExceptionInputError,
    );
    expect(() => evaluateInboundException({ ...input, requested_date: '10/11/2026' })).toThrow(
      InvalidInboundExceptionInputError,
    );
  });

  it('menolak expected_quantity negatif atau non-numerik', () => {
    const input = toInput(fixture.inbounds[0]);
    expect(() => evaluateInboundException({ ...input, expected_quantity: '-1.000000' })).toThrow(
      InvalidInboundExceptionInputError,
    );
    expect(() => evaluateInboundException({ ...input, expected_quantity: 'abc' })).toThrow(
      InvalidInboundExceptionInputError,
    );
  });

  it('menolak received_at tanpa offset pada penutup', () => {
    const input = toInput(fixture.inbounds[0]);
    const receiving = input.receiving_events.map((event) =>
      event.is_closing ? { ...event, received_at: '2026-11-11T15:00:00' } : event,
    );
    expect(() => evaluateInboundException({ ...input, receiving_events: receiving })).toThrow(
      InvalidInboundExceptionInputError,
    );
  });

  it('menolak as_of yang bukan tanggal sah', () => {
    const input = toInput(fixture.inbounds[0]);
    expect(() => evaluateInboundException({ ...input, as_of: 'bukan-tanggal' })).toThrow(
      InvalidInboundExceptionInputError,
    );
  });
});


describe('Canonical inbound assessment', () => {
  const input: InboundExceptionInput = {
    inbound_id: 'uji-assessment',
    requested_date: '2026-11-10',
    expected_quantity: '100',
    expected_uom: 'KG',
    as_of: '2026-11-15',
    commitment_events: [
      { event_ref: 'INITIAL', event_type: 'INITIAL', promised_date: '2026-11-11', event_at: '2026-11-09T08:00:00+07:00' },
      { event_ref: 'CHANGE', event_type: 'CHANGE', promised_date: '2026-11-13', event_at: '2026-11-11T08:00:00+07:00' },
    ],
    receiving_events: [],
  };
  const original: ReceivingEventInput = {
    event_ref: 'A', received_quantity: '8', uom: 'KG', received_at: '2026-11-12T00:30:00+07:00',
    is_closing: false, closing_reference: null,
  };
  const replacement = (ref: string, supersedes: string, quantity: string, date: string): ReceivingEventInput => ({
    ...original, event_ref: ref, received_quantity: quantity, supersedes_event_ref: supersedes, correction_event_at: date,
  });
  const closing: ReceivingEventInput = {
    ...original, event_ref: 'CLOSE', received_quantity: '0', received_at: '2026-11-15T00:00:00+07:00',
    is_closing: true, closing_reference: 'UJI-CLOSE',
  };

  it('mempertahankan original dan memilih effective berdasarkan batas waktu exact', () => {
    const evaluation = evaluateInboundException({ ...input, as_of: '2026-11-10' });
    expect(evaluation.assessment).toMatchObject({
      requested_date: '2026-11-10',
      original_commitment: { event_ref: 'INITIAL' }, effective_commitment: { event_ref: 'INITIAL' },
      quantity: { status: 'UNKNOWN', observed_received_quantity: '0.000000', remaining_quantity: null },
    });
    const later = evaluateInboundException(input);
    expect(later.assessment).toMatchObject({ original_commitment: { event_ref: 'INITIAL' }, effective_commitment: { event_ref: 'CHANGE' } });
  });

  it('menggunakan receipt aktif dalam chain koreksi tanpa menjumlahkan histori', () => {
    const events = [
      replacement('C', 'B', '11.5', '2026-11-14T23:59:59.999999+07:00'),
      original,
      replacement('B', 'A', '10', '2026-11-13T00:00:00.000000+07:00'),
    ];
    for (const [asOf, quantity, active] of [
      ['2026-11-12', '8.000000', 'A'], ['2026-11-13', '10.000000', 'B'], ['2026-11-14', '11.500000', 'C'],
    ]) {
      expect(evaluateInboundException({ ...input, as_of: asOf, receiving_events: events }).assessment)
        .toMatchObject({ active_receipt_refs: [active], quantity: { observed_received_quantity: quantity, progress: 'PARTIAL' } });
    }
  });

  it('tidak menilai OPEN 40 dari 100 sebagai final SHORT', () => {
    const evaluation = evaluateInboundException({ ...input, receiving_events: [{ ...original, received_quantity: '40' }] });
    expect(evaluation.final_exceptions).toEqual([]);
    expect(evaluation.assessment).toMatchObject({
      lifecycle: 'OPEN',
      quantity: { status: 'PENDING', observed_received_quantity: '40.000000', remaining_quantity: '60.000000', progress: 'PARTIAL' },
    });
  });

  it('memisahkan FINAL SHORT dan proxy keterlambatan serta menghitung union distinct', () => {
    const record = evaluateInboundException({ ...input, receiving_events: [{ ...original, received_quantity: '40' }, closing] });
    expect(record.assessment).toMatchObject({
      lifecycle: 'FINAL', quantity: { status: 'SHORT', observed_received_quantity: '40.000000' },
      time: { status: 'LATE', basis: 'CLOSING_PROXY', physical_delivery_at: null },
    });
    expect(record.assessment.quantity.last_observed_receipt_at).toBe(original.received_at);
    expect(record.assessment.closing_at).toBe(closing.received_at);
    expect(summarizeOperationalFindings([record, record])).toMatchObject({
      operational_exception_count: 1, time_exception_count: 1, quantity_exception_count: 1,
    });
  });

  it('menampilkan time exception walau receipt berbeda UOM', () => {
    const record = evaluateInboundException({ ...input, receiving_events: [{ ...original, uom: 'PCS' }, closing] });
    expect(record.final_exceptions).toEqual(['delivery delay']);
    expect(record.assessment.quantity).toMatchObject({
      status: 'NOT_COMPARABLE', observed_received_quantity: null, variance: null,
      observed_by_uom: [{ uom: 'PCS', quantity: '8.000000' }, { uom: 'KG', quantity: '0.000000' }],
    });
    expect(summarizeOperationalFindings([record])).toEqual({
      operational_exception_count: 1, time_exception_count: 1, quantity_exception_count: 0, not_comparable_count: 1,
      data_quality_inbound_count: 1,
    });
  });

  it('tidak mengasumsikan UOM referensi untuk receipt tanpa unit', () => {
    const record = evaluateInboundException({ ...input, receiving_events: [{ ...original, uom: undefined }] });
    expect(record.assessment.quantity).toMatchObject({
      status: 'NOT_COMPARABLE', observed_received_quantity: null, variance: null,
      observed_by_uom: [{ uom: null, quantity: '8.000000' }],
    });
  });

  it('menjaga closing tanpa komitmen sebagai penilaian waktu UNKNOWN', () => {
    const record = evaluateInboundException({ ...input, commitment_events: [], receiving_events: [closing] });
    expect(record.assessment.time.status).toBe('UNKNOWN');
    expect(record.assessment.data_quality).toContain('MISSING_COMMITMENT');
    expect(record.final_exceptions).not.toContain('delivery delay');
  });
});

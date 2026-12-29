import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { isBusinessDate, jakartaBusinessDate } from '../shared/business-time.js';
import { fitsStoredQuantity, formatQuantity, parseQuantity } from '../shared/quantity.js';
import { withTransaction } from '../shared/db/transaction.js';

describe('Fondasi tanggal dan kuantitas', () => {
  it('membatasi tanggal bisnis sesuai Jakarta dan menolak tanggal kalender yang tidak sah', () => {
    expect(jakartaBusinessDate(new Date('2026-12-19T16:59:59.999Z'))).toBe('2026-12-19');
    expect(jakartaBusinessDate(new Date('2026-12-19T17:00:00.000Z'))).toBe('2026-12-20');
    expect(isBusinessDate('2024-02-29')).toBe(true);
    expect(isBusinessDate('2026-02-29')).toBe(false);
    expect(isBusinessDate('2026-01-01T00:00:00Z')).toBe(false);
  });

  it('menjaga presisi numeric(20,6), membedakan null dari nol dan menolak overflow', () => {
    const max = parseQuantity('99999999999999.999999');
    expect(max).toBe(99999999999999999999n);
    expect(formatQuantity(max! - 1n)).toBe('99999999999999.999998');
    expect(fitsStoredQuantity(max! + 1n)).toBe(false);
    expect(parseQuantity('100000000000000')).toBeNull();
    expect(parseQuantity('0.0000001')).toBeNull();
    expect(parseQuantity(Infinity)).toBeNull();
    expect(parseQuantity(null)).toBeNull();
    expect(parseQuantity('0')).toBe(0n);
  });
});

describe('Transaksi PostgreSQL', () => {
  it('mengulang seluruh transaksi pada deadlock dan membatasi jumlah percobaan', async () => {
    const queries: string[] = [];
    const pool = {
      connect: async () => ({
        query: async (sql: string) => { queries.push(sql); },
        release: () => undefined,
      }),
    } as unknown as Pool;
    const deadlock = Object.assign(new Error('deadlock'), { code: '40P01' });
    await expect(withTransaction(pool, 'READ COMMITTED', async () => { throw deadlock; })).rejects.toBe(deadlock);
    expect(queries).toEqual(['BEGIN', 'ROLLBACK', 'BEGIN', 'ROLLBACK', 'BEGIN', 'ROLLBACK']);
  });

  it('tidak mengeksekusi ulang mutasi saat hasil COMMIT tidak diketahui', async () => {
    const connectionError = Object.assign(new Error('connection closed'), { code: '08006' });
    const queries: string[] = [];
    const pool = {
      connect: async () => ({
        query: async (sql: string) => {
          queries.push(sql);
          if (sql === 'COMMIT') throw connectionError;
        },
        release: () => undefined,
      }),
    } as unknown as Pool;
    let writes = 0;
    await expect(withTransaction(pool, 'READ COMMITTED', async () => ++writes)).rejects.toBe(connectionError);
    expect(writes).toBe(1);
    expect(queries).toEqual(['BEGIN', 'COMMIT', 'ROLLBACK']);
  });
});

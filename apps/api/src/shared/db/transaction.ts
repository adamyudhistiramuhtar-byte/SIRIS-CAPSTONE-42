import type { Pool, PoolClient } from 'pg';

type Isolation = 'READ COMMITTED' | 'REPEATABLE READ' | 'REPEATABLE READ READ ONLY';

export function isTransactionConflict(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === '40001' || code === '40P01';
}

export function isDatabaseConnectionLoss(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code ?? '';
  return code.startsWith('08') || ['ECONNRESET','EPIPE','ETIMEDOUT','57P01','57P02'].includes(code) ||
    (error instanceof Error && ['Connection terminated unexpectedly','Connection terminated'].includes(error.message));
}

/** Retry only errors for which PostgreSQL has definitively aborted the transaction. */
export async function withTransaction<T>(
  database: Pool | PoolClient,
  isolation: Isolation,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const pooled = !('release' in database);
    const client = pooled ? await database.connect() : database;
    let discard: Error | undefined;
    try {
      await client.query(isolation === 'READ COMMITTED' ? 'BEGIN' : `BEGIN ISOLATION LEVEL ${isolation}`);
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = new Error('Koneksi transaksi tidak dapat digunakan kembali.');
      }
      if (attempt === 3 || !isTransactionConflict(error) || (discard && !pooled)) throw error;
    } finally {
      if (pooled) client.release(discard);
    }
  }
}

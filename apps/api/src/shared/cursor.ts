import { z } from 'zod';
import { isBusinessDate } from './business-time.js';

export const cursorDate = z.string().refine(isBusinessDate).nullable();
export const exactCursorTime = z.string().datetime({ precision: 6 }).refine((value) => isBusinessDate(value.substring(0, 10)));

export function readCursor<T>(schema: z.ZodType<T>, value: string): T | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const result = schema.safeParse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export function writeCursor(values: readonly unknown[]): string {
  return Buffer.from(JSON.stringify(values)).toString('base64url');
}

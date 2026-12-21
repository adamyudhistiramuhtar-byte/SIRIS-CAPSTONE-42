import { isBusinessDate, jakartaBusinessDate } from '../../shared/business-time.js';

const timestamp = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:?\d{2})$/;

export function inboundInstantMicros(value: string): bigint | null {
  const match = timestamp.exec(value);
  if (!match || !isBusinessDate(match[1]) || match[2] >= '24:00:00') return null;
  const millis = Date.parse(`${match[1]}T${match[2]}${match[4]}`);
  if (!Number.isFinite(millis)) return null;
  const zone = match[4].replace(':', '');
  if (zone !== 'Z') {
    const hours = Number(zone.substring(1, 3));
    const minutes = Number(zone.substring(3));
    if (minutes > 59 || hours > 14 || (hours === 14 && minutes !== 0)) return null;
  }
  return BigInt(millis) * 1000n + BigInt((match[3] ?? '').padEnd(6, '0'));
}

export function inboundBusinessDate(value: string): string | null {
  return inboundInstantMicros(value) === null ? null : jakartaBusinessDate(new Date(value));
}

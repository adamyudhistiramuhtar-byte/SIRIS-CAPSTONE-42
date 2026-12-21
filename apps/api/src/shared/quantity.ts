const FRACTION_DIGITS = 6;
const SCALE = 1_000_000n;
const NUMERIC_20_6 = /^(-?)([0-9]{1,14})(?:\.([0-9]{1,6}))?$/;
const NUMERIC_21_6 = /^(-?)([0-9]{1,15})(?:\.([0-9]{1,6}))?$/;
const LIMIT = 10n ** 20n;
const VARIANCE_LIMIT = 10n ** 21n;

/** Parse a PostgreSQL NUMERIC(20,6) quantity without rounding. */
export function parseQuantity(value: unknown, precision: 20 | 21 = 20): bigint | null {
  if (typeof value !== 'string') return null;
  const match = (precision === 20 ? NUMERIC_20_6 : NUMERIC_21_6).exec(value);
  if (!match) return null;
  const [, sign, whole, fraction = ''] = match;
  const scaled = BigInt(whole) * SCALE + BigInt(fraction.padEnd(FRACTION_DIGITS, '0'));
  return sign === '-' ? -scaled : scaled;
}

export function formatQuantity(scaled: bigint): string {
  const absolute = scaled < 0n ? -scaled : scaled;
  const fraction = (absolute % SCALE).toString().padStart(FRACTION_DIGITS, '0');
  return `${scaled < 0n ? '-' : ''}${absolute / SCALE}.${fraction}`;
}

export function fitsStoredQuantity(scaled: bigint, precision: 20 | 21 = 20): boolean {
  const limit = precision === 20 ? LIMIT : VARIANCE_LIMIT;
  return scaled > -limit && scaled < limit;
}

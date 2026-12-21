export function generateIdempotencyKey(): string {
  const cryptoRef = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (array: Uint8Array) => Uint8Array } }).crypto;
  if (!cryptoRef) return '';
  const randomUUID = cryptoRef.randomUUID;
  if (randomUUID) return randomUUID.call(cryptoRef) || '';
  const getRandomValues = cryptoRef.getRandomValues;
  const bytes = new Uint8Array(16);
  if (getRandomValues) {
    getRandomValues.call(cryptoRef, bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return '';
}

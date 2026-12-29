import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  type ScryptOptions,
} from 'node:crypto';
const KEY_LENGTH = 64;
const COST = 16384;

function derive(
  password: string,
  salt: Buffer,
  length: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCallback(password, salt, length, options, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await derive(password, salt, KEY_LENGTH, {
    N: COST,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${COST}$8$1$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function isPasswordVerifier(encoded: string): boolean {
  const parts = encoded.split('$');
  return parts.length === 6 && parts[0] === 'scrypt' && parts[1] === String(COST) &&
    parts[2] === '8' && parts[3] === '1' && /^[0-9a-f]{32}$/i.test(parts[4]) && /^[0-9a-f]{128}$/i.test(parts[5]);
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  if (!isPasswordVerifier(encoded)) return false;
  const parts = encoded.split('$');
  try {
    const expected = Buffer.from(parts[5], 'hex');
    const actual = await derive(password, Buffer.from(parts[4], 'hex'), expected.length, {
      N: COST,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024,
    });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

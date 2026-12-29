import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AuthRepository, AuthSessionRecord } from './auth.types.js';
import { hashPassword, verifyPassword } from './password.js';
import { UnauthorizedError } from '../errors/app-error.js';

export const SESSION_COOKIE = 'siris_session';
export const CSRF_COOKIE = 'siris_csrf';
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export class AuthService {
  constructor(
    private readonly repository: AuthRepository,
    private readonly ttlHours = 8,
  ) {}

  async login(
    username: string,
    password: string,
  ): Promise<{ token: string; csrf: string; session: AuthSessionRecord }> {
    const user = await this.repository.findActiveUser(username);
    const dummyHash = await DUMMY_PASSWORD_HASH;
    const passwordValid = await verifyPassword(password, user?.passwordHash ?? dummyHash);
    if (!user || !passwordValid)
      throw new UnauthorizedError('Nama pengguna atau kata sandi tidak sesuai.');
    const token = randomBytes(32).toString('base64url');
    const csrf = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.ttlHours * 60 * 60 * 1000);
    await this.repository.createSession({
      userId: user.id,
      tokenHash: sha256(token),
      csrfHash: sha256(csrf),
      expiresAt,
      accessChangedAt: user.accessChangedAt,
    });
    const session = await this.repository.findSession(sha256(token));
    if (!session) throw new UnauthorizedError();
    return { token, csrf, session };
  }

  async authenticate(
    token: string | undefined,
  ): Promise<{ tokenHash: string; session: AuthSessionRecord }> {
    if (!token || token.length > 128) throw new UnauthorizedError();
    const tokenHash = sha256(token);
    const session = await this.repository.findSession(tokenHash);
    if (!session || session.expiresAt.getTime() <= Date.now()) throw new UnauthorizedError();
    await this.repository.touchSession(session.sessionId);
    return { tokenHash, session };
  }

  async logout(tokenHash: string): Promise<void> {
    await this.repository.revokeSession(tokenHash);
  }

  verifyCsrf(
    session: AuthSessionRecord,
    cookie: string | undefined,
    header: string | undefined,
  ): boolean {
    if (!cookie || !header || cookie.length > 128 || header.length > 128) return false;
    const suppliedHash = Buffer.from(sha256(cookie), 'hex');
    const storedHash = Buffer.from(session.csrfHash, 'hex');
    const sameTokens =
      Buffer.byteLength(cookie) === Buffer.byteLength(header) &&
      timingSafeEqual(Buffer.from(cookie), Buffer.from(header));
    return (
      sameTokens &&
      storedHash.length === suppliedHash.length &&
      timingSafeEqual(storedHash, suppliedHash)
    );
  }
}

const DUMMY_PASSWORD_HASH = hashPassword(randomBytes(32).toString('base64url'));

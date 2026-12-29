import type { UserRole } from '@siris/contracts';

export interface AuthWarehouse {
  id: string;
  code: string;
  name: string;
}

export interface AuthActor {
  accountId: string;
  username: string;
  displayName: string;
  role: UserRole;
  warehouses: AuthWarehouse[];
}

export interface AuthSessionRecord {
  sessionId: string;
  actor: AuthActor;
  csrfHash: string;
  expiresAt: Date;
}

export interface AuthRepository {
  findActiveUser(
    username: string,
  ): Promise<{
    id: string;
    username: string;
    passwordHash: string;
    displayName: string;
    role: UserRole;
    accessChangedAt?: string;
  } | null>;
  createSession(input: {
    userId: string;
    tokenHash: string;
    csrfHash: string;
    expiresAt: Date;
    accessChangedAt?: string;
  }): Promise<void>;
  findSession(tokenHash: string): Promise<AuthSessionRecord | null>;
  touchSession(sessionId: string): Promise<void>;
  revokeSession(tokenHash: string): Promise<void>;
}

declare global {
  namespace Express {
    interface Request {
      authContext?: AuthSessionRecord;
    }
  }
}

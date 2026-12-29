import { z } from 'zod';

export const uuid = z.string().length(36).regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .transform((value) => value.toLowerCase());
export const sha256 = z.string().length(64).regex(/^[0-9a-f]{64}$/);
export const sourceReference = z.string().min(1).max(128).refine((value) =>
  value === value.trim() && [...value].every((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127));
export const warningId = z.union([uuid, z.string().length(69).regex(/^warn_[0-9a-f]{64}$/)]);

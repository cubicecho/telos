import type { DB } from '@telos/db';
import * as dbSchema from '@telos/db/schema';
import { resolveConfig } from '@telos/runner/spec';
import { eq } from 'drizzle-orm';

// The account's AI config: the one model every run uses. The runner resolves it (runner/src/spec.ts); the
// server only stores it and hands it over with a claim, and reads it back resolved for Settings, through
// the same `resolveConfig`, so the form and a run never disagree about a blank.

/** The model settings a config row holds, by name. */
export const CONFIG_FIELDS = [
  'baseUrl',
  'model',
  'remoteAgent',
  'temperature',
  'maxTokens',
  'contextLength',
  'maxToolIterations',
  'toolDiscovery',
  'toolSelectModel',
  'reasoningEffort',
  'reasoningReplay',
  'requestTimeoutSeconds',
  'maxRetries',
] as const;

/**
 * An account's AI config, key included, or null where it has never set one.
 *
 * @param db - The database or a transaction.
 * @param userId - Whose.
 * @returns The row.
 */
export async function loadAiConfig(db: DB, userId: string): Promise<dbSchema.AiConfig | null> {
  const [row] = await db.select().from(dbSchema.aiConfigs).where(eq(dbSchema.aiConfigs.userId, userId));
  return row ?? null;
}

/**
 * The model a run asks for.
 *
 * @param config - The account's AI config.
 * @returns The model, or null where it names none.
 */
export function effectiveModel(config: dbSchema.AiConfig | null): string | null {
  return resolveConfig(config).config.model || null;
}

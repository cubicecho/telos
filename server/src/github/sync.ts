import type { DB } from '@telos/db';
import * as dbSchema from '@telos/db/schema';
import { and, isNotNull, isNull } from 'drizzle-orm';
import { GITHUB_DEFAULTS } from '../core/defaults.ts';
import { pullProject } from './pull.ts';

// Keeping every project that follows GitHub in step with it: each is pulled in turn, every few minutes.
// GitHub sends no webhook for a project a user owns, so polling is the one way that reaches both kinds.

/**
 * Pulls every project that follows a GitHub project and is not archived, one at a time, so one account's
 * many projects never spend its rate limit at once.
 *
 * @param db The database.
 * @param log Told about each project that could not be pulled.
 * @returns How many were pulled, and how many could not be.
 */
export async function syncAll(
  db: DB,
  log: (text: string) => void = console.log,
): Promise<{ pulled: number; failed: number }> {
  const followed: Array<{ id: string }> = await db
    .select({ id: dbSchema.projects.id })
    .from(dbSchema.projects)
    .where(and(isNotNull(dbSchema.projects.githubProjectId), isNull(dbSchema.projects.archivedAt)));
  let failed = 0;
  for (const { id } of followed) {
    const error = await pullProject(db, id);
    if (error) {
      failed += 1;
      log(`[github] could not pull project ${id}: ${error}`);
    }
  }
  return { pulled: followed.length - failed, failed };
}

/**
 * Syncs now, then every `everyMs`, until stopped. A round that is still running when the next is due
 * makes the next wait for the one after.
 *
 * @param db The database.
 * @param options How often, and where to say what went wrong.
 * @param options.everyMs The interval.
 * @param options.log Told about failures.
 * @returns Stops it.
 */
export function startGithubSync(
  db: DB,
  {
    everyMs = GITHUB_DEFAULTS.syncEveryMinutes * 60_000,
    log = console.log,
  }: { everyMs?: number; log?: (text: string) => void } = {},
): () => void {
  let running = false;
  const sync = () => {
    if (running) return;
    running = true;
    syncAll(db, log)
      .catch((error: unknown) => log(`[github] sync failed: ${error instanceof Error ? error.message : error}`))
      .finally(() => {
        running = false;
      });
  };
  sync();
  const timer = setInterval(sync, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

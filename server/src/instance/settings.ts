import type { DB } from '@telos/db';
import * as dbSchema from '@telos/db/schema';
import { and, eq, sql } from 'drizzle-orm';
import { AUTH_DEFAULTS } from '../core/defaults.ts';

// The instance's settings row, and its admins. There is one row or none; none
// reads as the defaults, which keep AI off.
//
// Changing how people sign in is an admin's. Before anyone has an account there
// is no admin to ask, so anyone may pair a provider from the login page, but
// only in the setup window that opens when the server starts.

const MS_PER_MINUTE = 60_000;

/**
 * Whether the instance's AI switch is on. Asked afresh every time, because an
 * admin can flip it while the server runs.
 *
 * @param db The database, or a transaction.
 * @returns The switch.
 */
export async function instanceAiOn(db: DB): Promise<boolean> {
  const [row] = await db
    .select({ aiEnabled: dbSchema.instanceSettings.aiEnabled })
    .from(dbSchema.instanceSettings)
    .limit(1);
  return row?.aiEnabled === true;
}

/**
 * Sets the instance's AI switch.
 *
 * @param db The database, or a transaction.
 * @param enabled The new value.
 */
export async function setInstanceAi(db: DB, enabled: boolean): Promise<void> {
  await db
    .insert(dbSchema.instanceSettings)
    .values({ aiEnabled: enabled })
    .onConflictDoUpdate({ target: dbSchema.instanceSettings.id, set: { aiEnabled: enabled, updatedAt: new Date() } });
}

/** The most runs the instance works at once, before an admin says otherwise. */
export const DEFAULT_RUN_LIMIT = 2;

/** The highest run limit an admin may set. */
export const MAX_RUN_LIMIT = 32;

/**
 * The most runs the instance works at once, across every runner and account.
 *
 * @param db The database, or a transaction.
 * @returns The limit.
 */
export async function instanceRunLimit(db: DB): Promise<number> {
  const [row] = await db
    .select({ runLimit: dbSchema.instanceSettings.runLimit })
    .from(dbSchema.instanceSettings)
    .limit(1);
  return row?.runLimit ?? DEFAULT_RUN_LIMIT;
}

/**
 * Sets the most runs the instance works at once. Lowering it stops nothing:
 * runs going now finish, and no new one starts until there is room.
 *
 * @param db The database, or a transaction.
 * @param limit The new limit, 1 to MAX_RUN_LIMIT.
 */
export async function setInstanceRunLimit(db: DB, limit: number): Promise<void> {
  await db
    .insert(dbSchema.instanceSettings)
    .values({ runLimit: limit })
    .onConflictDoUpdate({ target: dbSchema.instanceSettings.id, set: { runLimit: limit, updatedAt: new Date() } });
}

/**
 * SQL for how many more runs the instance may start now: its run limit less the
 * runs working inside their lease. Never below zero.
 */
export const INSTANCE_RUN_ROOM = sql`greatest(0,
  coalesce((SELECT run_limit FROM instance_settings LIMIT 1), ${DEFAULT_RUN_LIMIT})
  - (SELECT count(*)::int FROM runs WHERE status = 'running' AND lease_expires_at > now())
)`;

/** SQL that is true while the instance's AI switch is on, for queries that check every switch at once. */
export const INSTANCE_AI_ON = sql`EXISTS (SELECT 1 FROM instance_settings WHERE ai_enabled)`;

/**
 * Whether a user is an admin.
 *
 * @param db The database.
 * @param userId The user.
 * @returns Their flag.
 */
export async function isAdmin(db: DB, userId: string): Promise<boolean> {
  const [user] = await db
    .select({ isAdmin: dbSchema.users.isAdmin })
    .from(dbSchema.users)
    .where(eq(dbSchema.users.id, userId));
  return user?.isAdmin === true;
}

/**
 * Makes a new account the admin if the instance has none, so whoever sets an
 * instance up runs it.
 *
 * @param db The database.
 * @param userId The account just created.
 */
export async function claimFirstAdmin(db: DB, userId: string): Promise<void> {
  await db
    .update(dbSchema.users)
    .set({ isAdmin: true })
    .where(and(eq(dbSchema.users.id, userId), sql`NOT EXISTS (SELECT 1 FROM users WHERE is_admin)`));
}

/**
 * Whether anyone has an account yet.
 *
 * @param db The database.
 * @returns True once the first account exists.
 */
export async function hasUsers(db: DB): Promise<boolean> {
  const [row] = await db.select({ id: dbSchema.users.id }).from(dbSchema.users).limit(1);
  return row !== undefined;
}

/**
 * How long a new instance may be set up from its login page. It opens when the
 * server starts, so whoever installs Telos can pair a provider before there is
 * an account, and closes `AUTH_DEFAULTS.ssoSetupWindowMinutes` later: a
 * stranger who finds an instance nobody has signed up to cannot point its
 * sign-in at a provider of their own.
 */
export interface SetupWindow {
  /** When pairing without an account stops being allowed. */
  endsAt: Date;
}

/**
 * Opens the setup window.
 *
 * @param startedAt When the server started. `index.ts` captures it once, at boot; tests pass their own.
 * @returns The window, `AUTH_DEFAULTS.ssoSetupWindowMinutes` long.
 */
export function openSetupWindow(startedAt: Date): SetupWindow {
  return { endsAt: new Date(startedAt.getTime() + AUTH_DEFAULTS.ssoSetupWindowMinutes * MS_PER_MINUTE) };
}

/**
 * Whether the setup window is still open.
 *
 * @param window The window.
 * @param now The time to ask about.
 * @returns True before it ends.
 */
export function isSetupWindowOpen(window: SetupWindow, now = new Date()): boolean {
  return now.getTime() < window.endsAt.getTime();
}

/**
 * Whether a caller may change how people sign in: pair or unpair a provider,
 * and see its issuer. The pairing plugin asks it (auth/better-auth.ts).
 *
 * @param db The database.
 * @param userId The signed-in user, or null.
 * @param window The setup window, opened at boot.
 * @param now The time to ask about.
 * @returns True for an admin, at any time. While nobody has an account, true
 *   for anyone, but only within the setup window. Once anyone has an account, a
 *   stranger could otherwise point sign-in at a provider of their own and sign
 *   in as any address.
 */
export async function mayChangeSignIn(
  db: DB,
  userId: string | null,
  window: SetupWindow,
  now = new Date(),
): Promise<boolean> {
  if (!(await hasUsers(db))) return isSetupWindowOpen(window, now);
  return userId !== null && (await isAdmin(db, userId));
}

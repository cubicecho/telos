import type { DB } from '@telos/db';
import * as dbSchema from '@telos/db/schema';
import type { BuildSchemaConfig, WriteHookPayload } from '@vantreeseba/drizzle-graphql';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { GraphQLError } from 'graphql';
import { requireAuth } from '../auth/resolvers.ts';
import {
  assertCompletionMatchesLane,
  assertEveryProjectHasLanes,
  realignLanes,
  seedMissingLanes,
} from '../board/lanes.ts';
import { type Context, isAiActor } from '../core/context.ts';
import { badInput, forbidden, notFound } from '../core/errors.ts';
import { DOOR_TOOL_NAMES } from '../mcp/door.ts';
import { cancelRunsUnder } from '../runs/ready.ts';
import { assertNoBlockedCompletions, resultRows } from '../todos/blocking.ts';
import { stampActor } from '../todos/provenance.ts';
import { reachable } from './tenancy.ts';

// A row scope confines reads, updates and deletes, but it cannot reach a plain
// insert, and it says nothing about the rows a foreign key *points at*. These
// hooks close the two holes that leaves:
//
//   1. Ownership on insert — every id a caller can state must be theirs, and
//      for an AI caller one AI may see.
//   2. Blocking on completion — a write that marks a todo done goes through the
//      same check `completeTodo` does, so the generated `updateTodo` cannot
//      route around the dependency rule.
//
// They also stamp the actor on the transaction before anything touches a todo,
// so the history trigger can say who did it (provenance.ts).
//
// They run inside the mutation's own transaction, so a throw rolls the write
// back and there is no window between the check and the write.

// biome-ignore lint/suspicious/noExplicitAny: drizzle-orm 1.0 table/column type compat
type AnyTable = any;
type Row = Record<string, unknown>;

/** A foreign key and the parent table that says whether the caller owns its target. */
interface ForeignKey {
  /** Column property name on the referencing table. */
  key: string;
  /** Name used in the "not found" a caller sees — never leak another user's row. */
  entity: string;
  parent: AnyTable;
  /** The parent table's key, which names what of it the caller may reach (tenancy.ts). */
  name: 'projects' | 'todos' | 'labels' | 'lanes' | 'agents' | 'prompts';
}

const project: ForeignKey = { key: 'projectId', entity: 'Project', parent: dbSchema.projects, name: 'projects' };
const todo: ForeignKey = { key: 'todoId', entity: 'Todo', parent: dbSchema.todos, name: 'todos' };
const label: ForeignKey = { key: 'labelId', entity: 'Label', parent: dbSchema.labels, name: 'labels' };
const lane: ForeignKey = { key: 'laneId', entity: 'Lane', parent: dbSchema.lanes, name: 'lanes' };
const parentTodo: ForeignKey = { key: 'parentId', entity: 'Todo', parent: dbSchema.todos, name: 'todos' };
const agent: ForeignKey = { key: 'agentId', entity: 'Agent', parent: dbSchema.agents, name: 'agents' };
const prompt: ForeignKey = { key: 'promptId', entity: 'Prompt', parent: dbSchema.prompts, name: 'prompts' };
const onSuccessLane: ForeignKey = { key: 'onSuccessLaneId', entity: 'Lane', parent: dbSchema.lanes, name: 'lanes' };
const onFailureLane: ForeignKey = { key: 'onFailureLaneId', entity: 'Lane', parent: dbSchema.lanes, name: 'lanes' };
const newTodoLane: ForeignKey = { key: 'newTodoLaneId', entity: 'Lane', parent: dbSchema.lanes, name: 'lanes' };

const FOREIGN_KEYS: Record<string, ForeignKey[]> = {
  projects: [newTodoLane],
  lanes: [project, agent, onSuccessLane, onFailureLane],
  todos: [project, lane, parentTodo],
  todoLabels: [todo, label],
  projectLabels: [project, label],
  todoNotes: [todo],
  agents: [prompt],
};

/**
 * The rows a mutation is about to write: `values` on a create (one row or a
 * list), `set` on an update, one `set` per entry on a batch update. A delete
 * writes nothing and so has nothing to check.
 */
export function writtenRows(args: { values?: Row | Row[]; set?: Row; updates?: Array<{ set?: Row }> }): Row[] {
  if (args.values) return Array.isArray(args.values) ? args.values : [args.values];
  if (args.updates) return args.updates.flatMap((entry) => (entry.set ? [entry.set] : []));
  return args.set ? [args.set] : [];
}

/**
 * Refuses a write that points at a row the caller may not reach: someone
 * else's, or for an AI caller one AI may not see, which is the same answer.
 *
 * @param tx The mutation's transaction.
 * @param context The request.
 * @param rows The rows being written.
 * @param foreignKeys The foreign keys to check on them.
 * @returns Nothing.
 */
async function assertForeignKeysOwned(tx: DB, context: Context, rows: Row[], foreignKeys: ForeignKey[]): Promise<void> {
  for (const fk of foreignKeys) {
    const referenced = [
      ...new Set(rows.map((row) => row[fk.key]).filter((id): id is string => typeof id === 'string')),
    ];
    if (referenced.length === 0) continue;
    const owned: Array<{ id: string }> = await tx
      .select({ id: fk.parent.id })
      .from(fk.parent)
      .where(and(inArray(fk.parent.id, referenced), reachable(context, fk.name, fk.parent)));
    const ownedIds = new Set(owned.map((row) => row.id));
    if (referenced.some((id) => !ownedIds.has(id))) {
      // NOT_FOUND, not FORBIDDEN: "you may not touch this" would confirm the row
      // exists, which is itself something the caller is not entitled to know.
      throw notFound(fk.entity);
    }
  }
}

/** Whether this write is putting a non-null `completedAt` on any row. */
function marksComplete(args: Parameters<typeof writtenRows>[0]): boolean {
  return writtenRows(args).some((row) => 'completedAt' in row && row.completedAt != null);
}

/** Whether this write states a todo's completion, either way. */
function statesCompletion(args: Parameters<typeof writtenRows>[0]): boolean {
  return writtenRows(args).some((row) => 'completedAt' in row);
}

/** Whether this write states a todo's lane. */
function statesLane(args: Parameters<typeof writtenRows>[0]): boolean {
  return writtenRows(args).some((row) => 'laneId' in row);
}

/** Whether this write states any of `keys`. */
function states(args: Parameters<typeof writtenRows>[0], ...keys: string[]): boolean {
  return writtenRows(args).some((row) => keys.some((key) => key in row));
}

/** What of a project an AI caller may state. The rest is a person's: its switches, its prompt, and archiving it. */
const AI_PROJECT_COLUMNS = new Set(['id', 'name', 'description']);

/**
 * Holds an AI caller's project write to the columns it may state. The AI
 * switches are not among them for anyone: tenancy.ts stamps those.
 *
 * @param args The mutation's arguments.
 * @param context The request.
 * @returns Nothing.
 */
function holdAiProjectWrite(args: Parameters<typeof writtenRows>[0], context: Context): void {
  if (!isAiActor(context)) return;
  for (const row of writtenRows(args)) {
    const closed = Object.keys(row).find((key) => !AI_PROJECT_COLUMNS.has(key));
    if (closed !== undefined) {
      throw forbidden(`Only a person can set a project's ${closed}.`);
    }
  }
}

/**
 * "AI ignores this" is a person's instruction to agents, so no agent or key may
 * set it or, more to the point, clear it.
 */
function assertIgnoreFlagFromPerson(args: Parameters<typeof writtenRows>[0], context: Context): void {
  if (!states(args, 'aiIgnored') || context.actor.kind === 'user') return;
  throw forbidden('Only a person can change whether AI ignores a todo.');
}

/**
 * Asking for a run, and following a todo, are `runTodo`'s: it checks the lane's
 * agent would take the todo, and records who asked.
 */
function assertRunRequestUntouched(args: Parameters<typeof writtenRows>[0]): void {
  if (states(args, 'runRequestedAt') || states(args, 'followedAt')) {
    throw badInput('Use runTodo to ask for a todo to be run.');
  }
}

/**
 * What ties a row to GitHub, by table: written by the sync (server/src/github/),
 * which follows the project on GitHub, never by a generated write.
 */
const SYNC_COLUMNS: Record<'projects' | 'lanes' | 'todos', readonly string[]> = {
  projects: ['githubProjectId', 'githubFieldId', 'githubUrl', 'githubSyncedAt', 'githubSyncError'],
  lanes: ['githubOptionId', 'retiredAt'],
  todos: ['githubItemId', 'githubContentId', 'githubContentKind', 'githubUrl'],
};

/**
 * Refuses a generated write that states a column the sync owns.
 *
 * @param args The mutation's arguments.
 * @param table The table written.
 * @returns Nothing.
 */
function assertSyncColumnsUntouched(args: Parameters<typeof writtenRows>[0], table: keyof typeof SYNC_COLUMNS): void {
  if (states(args, ...SYNC_COLUMNS[table])) {
    throw badInput('What ties this to GitHub is kept by the sync, and cannot be written.');
  }
}

/**
 * A todo is split by its agent's run, and unsplit by `unsplitTodo`, so a plain
 * write cannot make or dissolve an umbrella.
 */
function assertSplitUntouched(args: Parameters<typeof writtenRows>[0]): void {
  if (states(args, 'splitAt')) {
    throw badInput('Use unsplitTodo to make a split todo an ordinary one again.');
  }
}

/**
 * People write plain notes. Reports and verdicts are what a run leaves behind,
 * and the server writes those itself, so a generated insert cannot pass one off.
 */
function assertPlainNotes(args: Parameters<typeof writtenRows>[0]): void {
  if (writtenRows(args).every((row) => row.kind === undefined || row.kind === 'note')) return;
  throw badInput('Only notes of kind "note" can be written directly.');
}

/**
 * A todo's parent is in its own project, and following parents never comes back
 * around. Checked over the caller's todos after the write, for the reason the
 * completion invariant is: the rows a `where` touched are not knowable before.
 */
async function assertParentsSound(tx: DB, userId: string): Promise<void> {
  const crossProject = resultRows(
    await tx.execute(sql`
      SELECT 1 FROM todos child JOIN todos parent ON parent.id = child.parent_id
      WHERE child.user_id = ${userId} AND parent.project_id <> child.project_id
      LIMIT 1
    `),
  );
  if (crossProject.length > 0) {
    throw badInput("A todo's parent must be in the same project.");
  }
  // The depth bound only stops the walk; any chain that long has already met a
  // repeat, since no user has that many todos stacked in one line.
  const cycles = resultRows(
    await tx.execute(sql`
      WITH RECURSIVE chain(start_id, parent_id, depth) AS (
        SELECT id, parent_id, 1 FROM todos WHERE user_id = ${userId} AND parent_id IS NOT NULL
        UNION ALL
        SELECT chain.start_id, t.parent_id, chain.depth + 1
        FROM chain JOIN todos t ON t.id = chain.parent_id
        WHERE t.parent_id IS NOT NULL AND chain.start_id <> chain.parent_id AND chain.depth < 1000
      )
      SELECT 1 FROM chain WHERE start_id = parent_id LIMIT 1
    `),
  );
  if (cycles.length > 0) {
    throw badInput('A todo cannot be its own ancestor.');
  }
}

/**
 * A lane's success and failure routes point within its own board. Checked over
 * the caller's lanes after the write, like the other invariants here.
 */
async function assertRoutesInProject(tx: DB, userId: string): Promise<void> {
  const stray = resultRows(
    await tx.execute(sql`
      SELECT 1 FROM lanes l JOIN lanes target ON target.id IN (l.on_success_lane_id, l.on_failure_lane_id)
      WHERE l.user_id = ${userId} AND target.project_id <> l.project_id
      LIMIT 1
    `),
  );
  if (stray.length === 0) return;
  throw badInput('A lane can only send todos to lanes on its own board.');
}

/**
 * A project's new todos land on its own board. Checked after the write, over
 * the caller's projects, as a lane's routes are.
 */
async function assertNewTodoLaneInProject(tx: DB, userId: string): Promise<void> {
  const stray = resultRows(
    await tx.execute(sql`
      SELECT 1 FROM projects p JOIN lanes l ON l.id = p.new_todo_lane_id
      WHERE p.user_id = ${userId} AND l.project_id <> p.id
      LIMIT 1
    `),
  );
  if (stray.length === 0) return;
  throw badInput("New todos can only land in a lane on the project's own board.");
}

/**
 * A lane that archives on a pass has no success route: one or the other.
 * Checked after the write, over the caller's lanes, so the message says what to
 * change rather than which constraint fired.
 */
async function assertArchiveOnSuccessFits(tx: DB, userId: string): Promise<void> {
  const rows = resultRows<{ name: string }>(
    await tx.execute(sql`
      SELECT l.name FROM lanes l
      WHERE l.user_id = ${userId} AND l.archive_on_success AND l.on_success_lane_id IS NOT NULL
      LIMIT 1
    `),
  );
  if (rows.length === 0) return;
  const [lane] = rows;
  throw badInput(
    `"${lane.name}" can archive on success or have a success route to a lane, not both. Clear one of them.`,
  );
}

/**
 * Which lane means done is `setDoneLane`'s to decide: moving the flag has to
 * move the todos with it, and a generated write would leave the board saying one
 * thing and the list another.
 */
function assertDoneFlagUntouched(args: Parameters<typeof writtenRows>[0]): void {
  if (!writtenRows(args).some((row) => 'isDone' in row)) return;
  throw badInput('Use setDoneLane to choose which lane marks a todo done.');
}

/** What a slug is made of: it is the prefix of every tool the server offers. */
const SERVER_SLUG = /^[A-Za-z0-9_-]+$/;
/** The slug of the board's own door, which every run has already. */
const TELOS_SLUG = 'telos';
const SLUG_CHARS = 60;

const isStrings = (value: unknown) => Array.isArray(value) && value.every((entry) => typeof entry === 'string');

/**
 * Whether an MCP server as written is one the runner could use. The table's
 * constraints say the same; this says it in words a form can show.
 */
async function assertServersSound(tx: DB, userId: string, rows: Row[], inserting: boolean): Promise<void> {
  for (const row of rows) {
    const { slug, url } = row;
    if ('slug' in row) {
      if (typeof slug !== 'string' || slug.length > SLUG_CHARS || SERVER_SLUG.test(slug) === false) {
        throw badServer('A slug is letters, digits, dashes and underscores, such as "docs": tools are named under it.');
      }
      if (slug === TELOS_SLUG) {
        throw badServer(`"${TELOS_SLUG}" is the board's own tools, which every agent has. Pick another slug.`);
      }
    }
    // A URL is the only way to reach a server: telos does not spawn stdio
    // servers, so there is no command to give instead.
    if (inserting || 'url' in row) {
      if (typeof url !== 'string' || url.trim() === '') {
        throw badServer('An MCP server needs a URL. Telos reaches servers over HTTP, and does not run stdio ones.');
      }
      const protocol = URL.canParse(url) ? new URL(url).protocol : '';
      if (protocol !== 'http:' && protocol !== 'https:') {
        throw badServer('The URL must be http or https.');
      }
    }
    if ('hiddenTools' in row && isStrings(row.hiddenTools) === false) {
      throw badServer('hiddenTools is a list of strings.');
    }
    if ('hooks' in row && Array.isArray(row.hooks) === false) {
      throw badServer('hooks is a list.');
    }
    for (const [key, least] of [
      ['connectTimeoutMs', 1],
      ['callTimeoutMs', 1],
      ['idleTimeoutMs', 0],
    ] as const) {
      const value = row[key];
      if (key in row && value !== null && (Number.isInteger(value) === false || (value as number) < least)) {
        throw badServer(
          `${key} is a whole number of milliseconds, ${least} or more, or null for the runner's default.`,
        );
      }
    }
    if (inserting && typeof slug === 'string') {
      const taken = await tx.$count(
        dbSchema.mcpServers,
        and(eq(dbSchema.mcpServers.userId, userId), eq(dbSchema.mcpServers.slug, slug)),
      );
      if (taken > 0) {
        throw badServer(`You already have an MCP server with the slug "${slug}". Pick another.`);
      }
    }
  }
}

function badServer(message: string): GraphQLError {
  return badInput(message);
}

/**
 * An agent's servers are absent (null: every server), or a list of slugs.
 * Anything else would be read as no list at all, which is every server.
 */
function assertServerListSound(rows: Row[]): void {
  for (const row of rows) {
    if ('mcpServerSlugs' in row && row.mcpServerSlugs !== null && isStrings(row.mcpServerSlugs) === false) {
      throw badInput('mcpServerSlugs is null for every server, or a list of slugs.');
    }
  }
}

/**
 * An agent's tools for its runs are absent (null: a run's default), or a list
 * of the door's tools that are off. A name the door does not have would be a
 * switch that switches nothing, so it is refused, as `setApiKeyTools` refuses
 * it for a key. So is a name given twice: a hook cannot rewrite the list it is
 * handed, and quietly storing something other than what was sent would be worse.
 */
function assertRunToolsSound(rows: Row[]): void {
  for (const row of rows) {
    if (!('toolsOff' in row) || row.toolsOff === null) continue;
    if (isStrings(row.toolsOff) === false) {
      throw badServer("toolsOff is null for a run's default, or a list of the MCP door's tools.");
    }
    const unknown = (row.toolsOff as string[]).filter((name) => !DOOR_TOOL_NAMES.has(name));
    if (unknown.length > 0) {
      throw badServer(`The MCP door has no tool ${unknown.join(', ')}.`);
    }
    const repeated = (row.toolsOff as string[]).filter((name, index, names) => names.indexOf(name) !== index);
    if (repeated.length > 0) {
      throw badServer(`toolsOff names ${[...new Set(repeated)].join(', ')} more than once.`);
    }
  }
}

/**
 * Holds the caller's todos to the board's rules after a write that created or
 * changed them. Checked after the statement rather than before it: a `where`
 * may name the affected rows by anything at all, so which todos a write
 * completes is only knowable once it has run. The rules are re-asserted over
 * the caller's todos, and a throw rolls the transaction back, statement
 * included.
 */
async function settleWrittenTodos({ args, context, operation, tx }: WriteHookPayload): Promise<void> {
  const created = operation === 'insert' || operation === 'upsert';
  const userId = requireAuth(context as Context);
  if (states(args, 'parentId')) await assertParentsSound(tx, userId);
  // Ignoring a todo stops whatever agent is working it.
  if (states(args, 'aiIgnored')) await cancelRunsUnder(tx, { userId, ignoredTodos: true });
  if (!created && !statesCompletion(args) && !statesLane(args)) return;
  if (marksComplete(args)) await assertNoBlockedCompletions(tx, userId);
  // A write that says what is done gets its lanes fixed to match; a write
  // that only names a lane is refused, because guessing which of the two the
  // caller meant would silently undo one of them.
  if (created || statesCompletion(args)) await realignLanes(tx, userId);
  await assertCompletionMatchesLane(tx, userId);
}

export const onWrite: NonNullable<BuildSchemaConfig['onWrite']> = {
  ...Object.fromEntries(
    Object.entries(FOREIGN_KEYS).map(([table, foreignKeys]) => [
      table,
      {
        before: async ({ args, context, tx }: WriteHookPayload) =>
          assertForeignKeysOwned(tx, context as Context, writtenRows(args), foreignKeys),
      },
    ]),
  ),
  lanes: {
    before: async ({ args, context, tx }: WriteHookPayload) => {
      assertDoneFlagUntouched(args);
      assertSyncColumnsUntouched(args, 'lanes');
      // Deleting a lane moves its todos (see `after`), which is history.
      await stampActor(tx, (context as Context).actor);
      await assertForeignKeysOwned(tx, context as Context, writtenRows(args), FOREIGN_KEYS.lanes);
    },
    // Deleting a lane sets its todos' `lane_id` to null, which can strand a
    // completed todo outside the done lane, and can empty a project's board
    // entirely. Re-asserted here for the same reason it is on todos: the
    // invariant, not the statement, is what must hold.
    after: async ({ args, context, tx }: WriteHookPayload) => {
      const userId = requireAuth(context as Context);
      if (states(args, 'onSuccessLaneId', 'onFailureLaneId')) await assertRoutesInProject(tx, userId);
      if (states(args, 'archiveOnSuccess', 'onSuccessLaneId')) await assertArchiveOnSuccessFits(tx, userId);
      await assertEveryProjectHasLanes(tx, userId);
      await realignLanes(tx, userId);
      await assertCompletionMatchesLane(tx, userId);
    },
  },
  agents: {
    before: async ({ args, context, tx }: WriteHookPayload) => {
      assertServerListSound(writtenRows(args));
      assertRunToolsSound(writtenRows(args));
      await assertForeignKeysOwned(tx, context as Context, writtenRows(args), FOREIGN_KEYS.agents);
    },
  },
  mcpServers: {
    before: async ({ args, context, operation, tx }: WriteHookPayload) =>
      assertServersSound(tx, requireAuth(context as Context), writtenRows(args), operation === 'insert'),
  },
  projects: {
    before: async ({ args, context, tx }: WriteHookPayload) => {
      holdAiProjectWrite(args, context as Context);
      assertSyncColumnsUntouched(args, 'projects');
      await assertForeignKeysOwned(tx, context as Context, writtenRows(args), FOREIGN_KEYS.projects);
    },
    after: async ({ args, context, tx }: WriteHookPayload) => {
      if (states(args, 'newTodoLaneId')) await assertNewTodoLaneInProject(tx, requireAuth(context as Context));
    },
    // A project without lanes has an empty board, so every project gets one at
    // the moment it is created — inside the creating transaction, so a project
    // never exists without it.
    insert: {
      after: async ({ context, tx }: WriteHookPayload) => seedMissingLanes(tx, requireAuth(context as Context)),
    },
  },
  todos: {
    before: async ({ args, context, tx }: WriteHookPayload) => {
      assertIgnoreFlagFromPerson(args, context as Context);
      assertRunRequestUntouched(args);
      assertSplitUntouched(args);
      assertSyncColumnsUntouched(args, 'todos');
      await assertForeignKeysOwned(tx, context as Context, writtenRows(args), FOREIGN_KEYS.todos);
      await stampActor(tx, (context as Context).actor);
    },
    insert: { after: settleWrittenTodos },
    upsert: { after: settleWrittenTodos },
    update: { after: settleWrittenTodos },
    updateMany: { after: settleWrittenTodos },
    // Archiving a todo stops whatever agent is working it. A hard delete takes
    // its runs with it.
    delete: {
      after: async ({ args, context, tx }: WriteHookPayload) => {
        if (!args.hard) await cancelRunsUnder(tx, { userId: requireAuth(context as Context), archivedTodos: true });
      },
    },
  },
  todoNotes: {
    before: async ({ args, context, tx }: WriteHookPayload) => {
      assertPlainNotes(args);
      await assertForeignKeysOwned(tx, context as Context, writtenRows(args), FOREIGN_KEYS.todoNotes);
    },
  },
};

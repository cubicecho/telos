import type { DB } from '@telos/db';
import * as dbSchema from '@telos/db/schema';
import { and, eq, isNotNull } from 'drizzle-orm';
import { GITHUB, stampActor } from '../todos/provenance.ts';
import {
  type Board,
  describeGithubError,
  type GithubClient,
  githubClient,
  type Item,
  readBoard,
  readItems,
  type SelectField,
} from './client.ts';
import { findConnection } from './connection.ts';

// Pulling a GitHub project into the project that follows it. GitHub owns the board: the options of the
// project's lanes' field are its lanes, in order, and its items are its todos. A pull makes telos match,
// as the `github` actor, and writes nothing that is already so, so a pull that finds no change leaves
// no history behind.
//
// Read first, outside any transaction (readSnapshot), then written in one (applySnapshot): a slow GitHub
// never holds the database, and a failed read changes nothing.

/** What the lane of items with no option on the field is called, as GitHub calls the column. */
export const NO_STATUS = 'No status';

/** A project's board on GitHub, as one pull read it. */
export interface Snapshot {
  board: Board;
  field: SelectField;
  items: Item[];
}

/** Why a pull could not read GitHub, in a sentence a person can act on. */
export class PullError extends Error {}

/**
 * Reads what a pull needs from GitHub.
 *
 * @param client The owner's client.
 * @param githubProjectId The project's node id.
 * @param fieldId The lanes' field.
 * @returns The snapshot.
 * @throws PullError when GitHub cannot be read, or the project or field is gone.
 */
export async function readSnapshot(client: GithubClient, githubProjectId: string, fieldId: string): Promise<Snapshot> {
  try {
    const board = await readBoard(client, githubProjectId);
    if (!board) throw new PullError('The GitHub project is gone, or your GitHub connection can no longer see it.');
    const field = board.fields.find((candidate) => candidate.id === fieldId);
    if (!field) throw new PullError('The field this project takes its lanes from is gone from the GitHub project.');
    return { board, field, items: await readItems(client, githubProjectId, field.name) };
  } catch (error) {
    throw error instanceof PullError ? error : new PullError(describeGithubError(error));
  }
}

/** The lane a new project marks done: the option the person chose, else one called Done, else the last. */
export function defaultDoneOptionId(field: SelectField): string | null {
  const named = field.options.find((option) => option.name.trim().toLowerCase() === 'done');
  return (named ?? field.options.at(-1))?.id ?? null;
}

type LaneRow = typeof dbSchema.lanes.$inferSelect;
type TodoRow = typeof dbSchema.todos.$inferSelect;

/**
 * Makes a project's lanes and todos match a snapshot, in `tx`, as the `github` actor.
 *
 * @param tx A transaction.
 * @param project The project that follows the GitHub project.
 * @param snapshot What was read from GitHub.
 * @param doneOptionId For a new project: the option whose lane is the done lane.
 */
export async function applySnapshot(
  tx: DB,
  project: { id: string; userId: string },
  snapshot: Snapshot,
  doneOptionId: string | null = null,
): Promise<void> {
  await stampActor(tx, GITHUB);
  const lanes = await pullLanes(tx, project, snapshot.field, doneOptionId);
  await pullItems(tx, project, snapshot.items, lanes);
}

/** A project's lanes once pulled: the lane for each option, and the No status lane. */
interface PulledLanes {
  byOption: Map<string, LaneRow>;
  noStatus: LaneRow;
}

/**
 * Options to lanes: one lane per option, in the field's order after the No status lane, named as the
 * option is. A lane whose option is gone is retired: it keeps its agent and routes, stops being the done
 * lane, and its todos follow their items, which GitHub has left with no option.
 */
async function pullLanes(
  tx: DB,
  project: { id: string; userId: string },
  field: SelectField,
  doneOptionId: string | null,
): Promise<PulledLanes> {
  const existing: LaneRow[] = await tx.select().from(dbSchema.lanes).where(eq(dbSchema.lanes.projectId, project.id));
  const byOption = new Map<string, LaneRow>();

  let noStatus = existing.find((lane) => lane.githubOptionId === null && lane.retiredAt === null);
  if (!noStatus) {
    noStatus = await insertLane(tx, project, { name: NO_STATUS, position: 0, githubOptionId: null, isDone: false });
  } else if (noStatus.position !== 0) {
    noStatus = await updateLane(tx, noStatus, { position: 0 });
  }

  for (const [index, option] of field.options.entries()) {
    const position = index + 1;
    const lane = existing.find((candidate) => candidate.githubOptionId === option.id);
    if (!lane) {
      const isDone = option.id === doneOptionId;
      byOption.set(
        option.id,
        await insertLane(tx, project, { name: option.name, position, githubOptionId: option.id, isDone }),
      );
      continue;
    }
    const changes: Partial<LaneRow> = {};
    if (lane.name !== option.name) changes.name = option.name;
    if (lane.position !== position) changes.position = position;
    if (lane.retiredAt !== null) changes.retiredAt = null;
    byOption.set(option.id, Object.keys(changes).length ? await updateLane(tx, lane, changes) : lane);
  }

  for (const lane of existing) {
    if (lane.githubOptionId === null || lane.retiredAt !== null || byOption.has(lane.githubOptionId)) continue;
    await updateLane(tx, lane, { retiredAt: new Date(), isDone: false });
  }
  return { byOption, noStatus };
}

async function insertLane(
  tx: DB,
  project: { id: string; userId: string },
  values: { name: string; position: number; githubOptionId: string | null; isDone: boolean },
): Promise<LaneRow> {
  const [lane] = await tx
    .insert(dbSchema.lanes)
    .values({ userId: project.userId, projectId: project.id, ...values })
    .returning();
  return lane;
}

async function updateLane(tx: DB, lane: LaneRow, changes: Partial<LaneRow>): Promise<LaneRow> {
  const [updated] = await tx
    .update(dbSchema.lanes)
    .set({ ...changes, updatedAt: new Date() })
    .where(eq(dbSchema.lanes.id, lane.id))
    .returning();
  return updated;
}

/**
 * Items to todos. A todo is in its item's option's lane, complete exactly when that lane is the done lane,
 * archived exactly when the item is, and holds the item's title and body. A todo whose item left the
 * project is archived. Each todo's position is its item's place on the board.
 */
async function pullItems(
  tx: DB,
  project: { id: string; userId: string },
  items: Item[],
  lanes: PulledLanes,
): Promise<void> {
  const existing: TodoRow[] = await tx
    .select()
    .from(dbSchema.todos)
    .where(and(eq(dbSchema.todos.projectId, project.id), isNotNull(dbSchema.todos.githubItemId)));
  const byItem = new Map(existing.map((todo) => [todo.githubItemId, todo]));
  const now = new Date();

  for (const [position, item] of items.entries()) {
    const lane = (item.optionId && lanes.byOption.get(item.optionId)) || lanes.noStatus;
    const wanted = {
      title: item.title,
      notes: item.body || null,
      laneId: lane.id,
      position,
      githubContentId: item.contentId,
      githubContentKind: item.kind,
      githubUrl: item.url,
    };
    const todo = byItem.get(item.id);
    if (!todo) {
      await tx.insert(dbSchema.todos).values({
        userId: project.userId,
        projectId: project.id,
        githubItemId: item.id,
        ...wanted,
        completedAt: lane.isDone ? now : null,
        archivedAt: item.archived ? now : null,
      });
      continue;
    }
    const changes: Partial<TodoRow> = {};
    for (const [key, value] of Object.entries(wanted) as Array<[keyof typeof wanted, unknown]>) {
      if (todo[key] !== value) Object.assign(changes, { [key]: value });
    }
    if (lane.isDone !== (todo.completedAt !== null)) changes.completedAt = lane.isDone ? now : null;
    if (item.archived !== (todo.archivedAt !== null)) changes.archivedAt = item.archived ? now : null;
    if (Object.keys(changes).length) {
      await tx.update(dbSchema.todos).set(changes).where(eq(dbSchema.todos.id, todo.id));
    }
  }

  const listed = new Set(items.map((item) => item.id));
  for (const todo of existing) {
    if (listed.has(todo.githubItemId as string) || todo.archivedAt !== null) continue;
    await tx.update(dbSchema.todos).set({ archivedAt: now }).where(eq(dbSchema.todos.id, todo.id));
  }
}

/**
 * Pulls a project that follows a GitHub project, through its owner's connection, and records when, or
 * why it could not.
 *
 * @param db The database.
 * @param projectId The project.
 * @returns The reason it could not pull, or null when it did.
 */
export async function pullProject(db: DB, projectId: string): Promise<string | null> {
  const [project] = await db.select().from(dbSchema.projects).where(eq(dbSchema.projects.id, projectId));
  if (!project?.githubProjectId || !project.githubFieldId) return 'This project does not follow a GitHub project.';
  const connection = await findConnection(db, project.userId);
  let error: string | null = null;
  if (!connection) {
    error = 'Connect GitHub in Settings to keep this project in step with GitHub.';
  } else {
    try {
      const snapshot = await readSnapshot(
        githubClient(connection.token),
        project.githubProjectId,
        project.githubFieldId,
      );
      await db.transaction(async (tx: DB) => {
        await applySnapshot(tx, project, snapshot);
        await tx
          .update(dbSchema.projects)
          .set({ githubSyncedAt: new Date(), githubSyncError: null, githubUrl: snapshot.board.url })
          .where(eq(dbSchema.projects.id, project.id));
      });
      return null;
    } catch (caught) {
      if (!(caught instanceof PullError)) throw caught;
      error = caught.message;
    }
  }
  await db.update(dbSchema.projects).set({ githubSyncError: error }).where(eq(dbSchema.projects.id, project.id));
  return error;
}

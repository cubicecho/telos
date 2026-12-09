import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { lanes } from './lanes.ts';
import { projects } from './projects.ts';
import { users } from './users.ts';

export const todos = pgTable(
  'todos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    // What the todo is actually for, when a title cannot hold it. Nullable
    // rather than defaulted to '': "no notes" and "an empty note" are the same
    // thing, and only one of them should be storable.
    notes: text('notes'),
    // What "done" means for this todo, when it is worth writing down. An agent
    // is judged against it; a person can simply read it.
    acceptance: text('acceptance'),
    // The todo this one was split out of. `set null` because deleting the
    // parent should leave the pieces standing. write-guards.ts keeps the
    // chain acyclic.
    parentId: uuid('parent_id').references((): AnyPgColumn => todos.id, { onDelete: 'set null' }),
    // When an agent split this todo into pieces, making it an umbrella: never
    // run, closed by the `todos_settle_umbrella` trigger when its last open
    // piece is, and reopened when one reopens. `unsplitTodo` clears it.
    splitAt: timestamp('split_at', { withTimezone: true }),
    // "Hands off": no agent picks this todo up or reads it, whatever its
    // project's AI switch says. Only a person may set or clear it.
    aiIgnored: boolean('ai_ignored').notNull().default(false),
    // A person asked for this todo to be worked once where it stands
    // (runTodo). Cleared when a run claims it, and by the `todos_run_request`
    // trigger when the todo moves, is done, archived or ignored.
    runRequestedAt: timestamp('run_requested_at', { withTimezone: true }),
    // A person asked for this todo to be run in a project that follows what it
    // is asked for (run mode `follow`): every lane it goes on to works it by
    // itself. Set by runTodo beside runRequestedAt, but kept when the todo
    // moves; the `todos_run_request` trigger clears it when the todo is done,
    // archived or ignored, and leaving follow mode or closing the project does too.
    followedAt: timestamp('followed_at', { withTimezone: true }),
    // Which board column the todo sits in. Nullable because a project may have
    // no lanes yet, and `set null` because deleting a lane must not delete work.
    laneId: uuid('lane_id').references(() => lanes.id, { onDelete: 'set null' }),
    // A todo is done when this is set. Never write it directly — completeTodo
    // and reopenTodo own the transition, and the write guard enforces that a
    // blocked todo cannot be completed however the write arrives.
    completedAt: timestamp('completed_at', { withTimezone: true }),
    // When the work is wanted by, if it is wanted by any particular time —
    // most todos are not. Unlike completedAt this carries no invariant: no
    // lane, guard or count reads it, so it is safe for a plain update to set.
    dueAt: timestamp('due_at', { withTimezone: true }),
    // Put away, not gone: set by `deleteTodo`, cleared by `restoreTodo`, and
    // only `deleteTodo(hard: true)` removes the row. The generated reads hide
    // archived todos (build-schema.ts `softDelete`); the hand-written SQL has
    // to say so itself.
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    position: integer('position').notNull().default(0),
    // In a project that follows GitHub, the item this todo is (its node id), what the item holds (an
    // issue's, pull request's or draft issue's node id, and which of those) and where to open it.
    // Written by the sync only.
    githubItemId: text('github_item_id'),
    githubContentId: text('github_content_id'),
    githubContentKind: text('github_content_kind'),
    githubUrl: text('github_url'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // `$onUpdate` rather than a stamp at each call site. The hand-written
    // resolvers set this themselves, but generated writes — which is how the
    // edit dialog saves — never did, so the column was stale for exactly the
    // path a reader would check it on. Application-level, so no migration.
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('idx_todos_user_id').on(t.userId),
    index('idx_todos_project_id').on(t.projectId),
    index('idx_todos_completed_at').on(t.completedAt),
    index('idx_todos_lane_id').on(t.laneId),
    index('idx_todos_parent_id').on(t.parentId),
    index('idx_todos_archived_at').on(t.archivedAt),
    // Not yet load-bearing: the due-date sort runs in the client over the
    // project's already-fetched rows. It is here because the column is the
    // obvious thing to order or filter on server-side the moment a project
    // outgrows one query, and because an index added later is a migration on
    // a table that by then has rows.
    index('idx_todos_due_at').on(t.dueAt),
    uniqueIndex('uq_todos_project_github_item').on(t.projectId, t.githubItemId),
    check('ck_todos_github_content_kind', sql`${t.githubContentKind} in ('draft', 'issue', 'pullRequest')`),
  ],
);

export type Todo = typeof todos.$inferSelect;
export type NewTodo = typeof todos.$inferInsert;

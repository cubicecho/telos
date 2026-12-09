import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { lanes } from './lanes.ts';
import { users } from './users.ts';

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    // Standing instructions for every agent working this project's todos
    // (where artifacts go, the repo's conventions), kept apart from the
    // description, which is for people. A person's only: an AI caller may
    // not write it (AI_PROJECT_COLUMNS in write-guards.ts), as it may not
    // write an agent's instructions.
    prompt: text('prompt'),
    // The project's AI switch, under the account's (users.aiEnabled) and the
    // instance's (AI_ENABLED). Off by default: an agent only ever works on a
    // project somebody deliberately opened to it. Set through
    // setProjectAiEnabled, never a generated write — see write-guards.ts.
    aiEnabled: boolean('ai_enabled').notNull().default(false),
    // How far lanes' agents go by themselves while aiEnabled is on (RUN_MODES):
    // `auto`, every ready todo is worked; `lane`, a todo is worked only when a
    // person asks (runTodo), one lane at a time; `follow`, once asked for, a todo
    // is worked in every lane it goes on to (todos.followedAt). Means nothing
    // while aiEnabled is off. Set through setProjectAiMode, as aiEnabled is.
    runMode: text('run_mode').notNull().default('lane'),
    // Where new todos land: a submitted request, or the todos a run proposes.
    // Unset, or a done lane, and they land in the first open
    // lane (findNewTodoLaneId).
    newTodoLaneId: uuid('new_todo_lane_id').references((): AnyPgColumn => lanes.id, { onDelete: 'set null' }),
    // The GitHub project this one follows, when it follows one (server/src/github/): its node id, the
    // single-select field whose options are its lanes, and where it is on GitHub. Null for a project
    // kept only in telos. Written by the sync only (SYNC_COLUMNS in write-guards.ts).
    githubProjectId: text('github_project_id'),
    githubFieldId: text('github_field_id'),
    githubUrl: text('github_url'),
    // When the sync last read it, and why its last try failed, if it did.
    githubSyncedAt: timestamp('github_synced_at', { withTimezone: true }),
    githubSyncError: text('github_sync_error'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_projects_user_id').on(t.userId),
    // An account follows a GitHub project once.
    uniqueIndex('uq_projects_user_github_project').on(t.userId, t.githubProjectId),
    check('ck_projects_run_mode', sql`${t.runMode} in ('auto', 'lane', 'follow')`),
  ],
);

/** How far a project's agents go by themselves, as `projects.run_mode` stores it. */
export const RUN_MODES = ['auto', 'lane', 'follow'] as const;
export type RunMode = (typeof RUN_MODES)[number];

export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;

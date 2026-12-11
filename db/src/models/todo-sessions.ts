import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { users } from './users.ts';

// A todo as a hook session: the todo is the session the AI config's MCP hooks file things under
// (runner/src/execute.ts), and this is the record that one was opened, kept apart from `runs` so
// retention pruning a todo's runs does not make its next run look like its first, and so it outlives
// the todo. One per todo, as every run of a todo is a turn of the same session.
//
// `todo_id` has no foreign key on purpose: when the todo is hard-deleted the `todos_end_sessions`
// trigger (todo_sessions migration) stamps `deleted_at`, and the row waits for the runner to tell the
// account's servers (`sessionDelete`) before it goes. Written only by the server (runs/resolvers.ts,
// runs/session-deletes.ts), so it generates nothing.
export const todoSessions = pgTable(
  'todo_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    todoId: uuid('todo_id').notNull(),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    // Set when the todo was deleted: `sessionDelete` is owed.
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    // How many times the runner has taken it to tell the servers.
    attempts: integer('attempts').notNull().default(0),
    // Not to be taken again before this: a runner holds it, or it failed and waits.
    retryAt: timestamp('retry_at', { withTimezone: true }),
    // Why the last attempt did not get through.
    error: text('error'),
  },
  (t) => [
    index('idx_todo_sessions_user_id').on(t.userId),
    uniqueIndex('uq_todo_sessions_todo').on(t.todoId),
    index('idx_todo_sessions_deleted_at').on(t.deletedAt).where(sql`deleted_at IS NOT NULL`),
    check('ck_todo_sessions_attempts', sql`${t.attempts} >= 0`),
  ],
);

export type TodoSession = typeof todoSessions.$inferSelect;
export type NewTodoSession = typeof todoSessions.$inferInsert;

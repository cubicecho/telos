import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { todos } from './todos.ts';
import { users } from './users.ts';

/**
 * Who changed a row. The server's `ActorKind`, less `anonymous`, and with `github`: the
 * sync pulling a change from a GitHub project, which is never behind a request.
 */
export const ACTOR_KINDS = ['user', 'apiKey', 'agent', 'system', 'github'] as const;
export type ActorKindValue = (typeof ACTOR_KINDS)[number];

/**
 * What a note is. People write `note`s. `report` (what a run did), `verdict`
 * (whether a review passed) and `question` (what a run asked a person, which
 * holds its todo until a person writes a note after it) are written by the
 * server on an agent's behalf, never through generated CRUD.
 */
export const NOTE_KINDS = ['note', 'report', 'verdict', 'question'] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

// A todo's running commentary. What a run wrote stays as written, so what an
// agent said is what it said. A plain note can be rewritten or taken away by
// whoever wrote it (server todos/notes.ts), and says when it was.
export const todoNotes = pgTable(
  'todo_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    todoId: uuid('todo_id')
      .notNull()
      .references(() => todos.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<NoteKind>().notNull().default('note'),
    body: text('body').notNull(),
    // Stamped from the request (tenancy.ts), never stated by the caller.
    actorKind: text('actor_kind').$type<ActorKindValue>().notNull().default('user'),
    actorKeyId: uuid('actor_key_id'),
    // The run that wrote it. A plain id, as on todo_events: what a run said
    // outlives the run's own row.
    runId: uuid('run_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // When its author last rewrote it. Null for a note that reads as written.
    editedAt: timestamp('edited_at', { withTimezone: true }),
  },
  (t) => [index('idx_todo_notes_user_id').on(t.userId), index('idx_todo_notes_todo_id').on(t.todoId)],
);

export type TodoNote = typeof todoNotes.$inferSelect;
export type NewTodoNote = typeof todoNotes.$inferInsert;

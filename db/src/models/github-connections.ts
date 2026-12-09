import { jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { users } from './users.ts';

/**
 * An account's GitHub connection: the classic token the projects it follows on GitHub are read through
 * (server/src/github/connection.ts), with who GitHub says it belongs to and its scopes when it was saved.
 * One per account. The token is a credential, which is why the table is not in the GraphQL schema
 * (SERVER_TABLES): `setGithubToken` writes it and only the sync reads it back.
 */
export const githubConnections = pgTable('github_connections', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  token: text('token').notNull(),
  /** The GitHub login the token belongs to. */
  login: text('login').notNull(),
  /** The token's scopes, as GitHub listed them when it was saved. */
  scopes: jsonb('scopes').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A GitHub connection row as read. */
export type GithubConnection = typeof githubConnections.$inferSelect;

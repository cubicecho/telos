import { request } from '@octokit/request';
import type { DB } from '@telos/db';
import * as dbSchema from '@telos/db/schema';
import { eq } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import type { MutationResolvers, QueryResolvers } from '../../__generated__/resolvers.ts';
import { requireAuth } from '../auth/resolvers.ts';
import { githubApiUrl } from '../core/config.ts';
import { badInput, errorMessage } from '../core/errors.ts';
import { attachResolvers } from '../graphql/attach-resolvers.ts';
import { type GithubClient, githubClient } from './client.ts';

// An account's GitHub connection: the classic token the projects it follows on GitHub are read
// through. A person's only (graphql/permissions.ts). The token is checked with GitHub before it is
// kept, and is never read back through the API.

/** The scope a token needs: read and write access to projects (Projects v2). */
export const PROJECT_SCOPE = 'project';
/** The scope that lets a token see items from private repositories, which GitHub hides from one without it. */
export const REPO_SCOPE = 'repo';

const GITHUB_SDL = parse(`
  "The GitHub account an account's projects that follow GitHub are read through."
  type GithubConnection {
    "The GitHub login the token belongs to."
    login: String!
    "The token's scopes, as GitHub listed them when it was saved."
    scopes: [String!]!
    "Whether the token has the repo scope. Without it, items from private repositories are hidden."
    seesPrivateRepos: Boolean!
    connectedAt: DateTime!
  }

  extend type Query {
    "The caller's GitHub connection, or null with none."
    githubConnection: GithubConnection
  }

  extend type Mutation {
    """
    Checks a classic personal access token with GitHub and keeps it, replacing any before it. BAD_USER_INPUT
    when GitHub refuses it, when it is not a classic token, or when it lacks the project scope.
    """
    setGithubToken(token: String!): GithubConnection!
    "Forgets the caller's token. True if there was one."
    removeGithubConnection: Boolean!
  }
`);

/** What GitHub says about a token. */
export interface TokenOwner {
  login: string;
  scopes: string[];
}

/**
 * Asks GitHub whose a token is and what it may do. Only a classic token lists its scopes, in the
 * `x-oauth-scopes` header of any REST response, so it is asked through REST, not GraphQL.
 *
 * @param token The token, as pasted.
 * @returns Its owner's login and its scopes.
 * @throws BAD_USER_INPUT when GitHub refuses it, it is not a classic token, or it lacks the project scope.
 */
export async function checkToken(token: string): Promise<TokenOwner> {
  let response: Awaited<ReturnType<typeof request<'GET /user'>>>;
  try {
    response = await request('GET /user', { baseUrl: githubApiUrl(), headers: { authorization: `token ${token}` } });
  } catch (error) {
    if (statusOf(error) === 401) throw badInput('GitHub did not accept that token. Check it was copied whole.');
    throw badInput(`GitHub could not be asked about the token: ${errorMessage(error)}`);
  }
  const listed = response.headers['x-oauth-scopes'];
  if (listed === undefined) {
    throw badInput(
      `That is not a classic token. Make a classic personal access token with the ${PROJECT_SCOPE} scope.`,
    );
  }
  const scopes = String(listed)
    .split(',')
    .map((scope) => scope.trim())
    .filter(Boolean);
  if (!scopes.includes(PROJECT_SCOPE)) {
    throw badInput(`The token needs the ${PROJECT_SCOPE} scope, to read and move items in your projects.`);
  }
  return { login: response.data.login, scopes };
}

/** The HTTP status a failed `@octokit/request` call carries, if any. */
function statusOf(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number') {
    return error.status;
  }
  return undefined;
}

/**
 * The account's connection, with its token, for the sync to read GitHub through.
 *
 * @param db The database.
 * @param userId The account.
 * @returns The connection, or undefined with none.
 */
export async function findConnection(db: DB, userId: string): Promise<dbSchema.GithubConnection | undefined> {
  const [connection] = await db
    .select()
    .from(dbSchema.githubConnections)
    .where(eq(dbSchema.githubConnections.userId, userId));
  return connection;
}

/**
 * A client for the account's GitHub connection.
 *
 * @param db The database.
 * @param userId The account.
 * @returns The client.
 * @throws BAD_USER_INPUT when the account has not connected GitHub.
 */
export async function clientFor(db: DB, userId: string): Promise<GithubClient> {
  const connection = await findConnection(db, userId);
  if (!connection) throw badInput('Connect GitHub in Settings first.');
  return githubClient(connection.token);
}

/** The connection as the API shows it, without its token. */
function shown(connection: dbSchema.GithubConnection) {
  return {
    login: connection.login,
    scopes: connection.scopes,
    seesPrivateRepos: connection.scopes.includes(REPO_SCOPE),
    connectedAt: connection.updatedAt,
  };
}

export function applyGithubConnectionExtension(schema: GraphQLSchema): GraphQLSchema {
  const extendedSchema = extendSchema(schema, GITHUB_SDL);
  const queries: QueryResolvers = {};
  const mutations: MutationResolvers = {};

  queries.githubConnection = async (_parent, _args, context) => {
    const connection = await findConnection(context.db, requireAuth(context));
    return connection ? shown(connection) : null;
  };

  mutations.setGithubToken = async (_parent, args, context) => {
    const token = args.token.trim();
    const owner = await checkToken(token);
    const values = { token, login: owner.login, scopes: owner.scopes, updatedAt: new Date() };
    const [connection] = await context.db
      .insert(dbSchema.githubConnections)
      .values({ userId: requireAuth(context), ...values })
      .onConflictDoUpdate({ target: dbSchema.githubConnections.userId, set: values })
      .returning();
    return shown(connection);
  };

  mutations.removeGithubConnection = async (_parent, _args, context) => {
    const removed = await context.db
      .delete(dbSchema.githubConnections)
      .where(eq(dbSchema.githubConnections.userId, requireAuth(context)))
      .returning({ userId: dbSchema.githubConnections.userId });
    return removed.length > 0;
  };

  return attachResolvers(extendedSchema, { Query: queries, Mutation: mutations });
}

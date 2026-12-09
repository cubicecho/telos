import * as dbSchema from '@telos/db/schema';
import { and, eq, inArray } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import type { QueryResolvers } from '../../__generated__/resolvers.ts';
import { requireAuth } from '../auth/resolvers.ts';
import { badInput, notFound } from '../core/errors.ts';
import { attachResolvers } from '../graphql/attach-resolvers.ts';
import { describeGithubError, type GithubClient, listProjects, readBoard } from './client.ts';
import { clientFor } from './connection.ts';

// Following a GitHub project: what a person picks from, through their GitHub connection. A person's only
// (graphql/permissions.ts).

const FOLLOW_SDL = parse(`
  "A GitHub project the caller's GitHub connection can see, to follow."
  type GithubProjectChoice {
    "Its node id."
    id: String!
    title: String!
    number: Int!
    url: String!
    "The user or organization that owns it."
    owner: String!
    closed: Boolean!
    "The caller's project that already follows it, if one does."
    followedBy: UUID
  }

  "A single-select field on a GitHub project, whose options can be a project's lanes."
  type GithubFieldChoice {
    id: String!
    name: String!
    "In the order GitHub shows them."
    options: [GithubOptionChoice!]!
  }

  type GithubOptionChoice {
    id: String!
    name: String!
  }

  extend type Query {
    """
    The GitHub projects the caller's connection can see: their own, then their organizations'. BAD_USER_INPUT
    when they have not connected GitHub, or GitHub could not be read.
    """
    githubProjects: [GithubProjectChoice!]!
    """
    A GitHub project's single-select fields. NOT_FOUND when the connection cannot see the project;
    BAD_USER_INPUT as for githubProjects.
    """
    githubFields(githubProjectId: String!): [GithubFieldChoice!]!
  }
`);

/**
 * Runs a read of GitHub, answering a failure as BAD_USER_INPUT with what to do about it.
 *
 * @param read The read.
 * @returns What it read.
 */
async function fromGithub<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    throw badInput(describeGithubError(error));
  }
}

export function applyGithubFollowExtension(schema: GraphQLSchema): GraphQLSchema {
  const extendedSchema = extendSchema(schema, FOLLOW_SDL);
  const queries: QueryResolvers = {};

  queries.githubProjects = async (_parent, _args, context) => {
    const userId = requireAuth(context);
    const client: GithubClient = await clientFor(context.db, userId);
    const projects = await fromGithub(() => listProjects(client));
    const ids = projects.map((project) => project.id);
    const followed = ids.length
      ? await context.db
          .select({ id: dbSchema.projects.id, githubProjectId: dbSchema.projects.githubProjectId })
          .from(dbSchema.projects)
          .where(and(eq(dbSchema.projects.userId, userId), inArray(dbSchema.projects.githubProjectId, ids)))
      : [];
    const followedBy = new Map(followed.map((row) => [row.githubProjectId, row.id]));
    return projects.map((project) => ({ ...project, followedBy: followedBy.get(project.id) ?? null }));
  };

  queries.githubFields = async (_parent, args, context) => {
    const client = await clientFor(context.db, requireAuth(context));
    const board = await fromGithub(() => readBoard(client, args.githubProjectId));
    if (!board) throw notFound('GitHub project');
    return board.fields;
  };

  return attachResolvers(extendedSchema, { Query: queries });
}

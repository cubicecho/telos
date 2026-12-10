import type { DB } from '@telos/db';
import * as dbSchema from '@telos/db/schema';
import { and, eq, inArray } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import type { MutationResolvers, QueryResolvers } from '../../__generated__/resolvers.ts';
import { requireAuth } from '../auth/resolvers.ts';
import { badInput, conflict, notFound } from '../core/errors.ts';
import { loadOwnedProject } from '../core/owned.ts';
import { attachResolvers } from '../graphql/attach-resolvers.ts';
import { describeGithubError, type GithubClient, listProjects, readBoard, readItems } from './client.ts';
import { clientFor } from './connection.ts';
import { applySnapshot, defaultDoneOptionId, pullProject } from './pull.ts';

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

  extend type Mutation {
    """
    Makes a project that follows a GitHub project, named as it is, and pulls it: its lanes are the options of
    the single-select field \`fieldId\`, after a No status lane, and its todos are its items. \`doneOptionId\`'s
    lane is the done lane; left out, the option called Done, else the last. NOT_FOUND when the caller's
    connection cannot see the project; CONFLICT when the caller already follows it; BAD_USER_INPUT when they
    have not connected GitHub, GitHub could not be read, or the field or option is not the project's.
    """
    followGithubProject(githubProjectId: String!, fieldId: String!, doneOptionId: String): Project!
    """
    Pulls a project that follows a GitHub project now, rather than at the next sync. A pull that could not
    read GitHub is not an error here: the project's githubSyncError says why. BAD_USER_INPUT for a project
    that follows none; NOT_FOUND for one that is not the caller's.
    """
    syncProject(id: UUID!): Project!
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
  const mutations: MutationResolvers = {};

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

  mutations.followGithubProject = async (_parent, args, context) => {
    const userId = requireAuth(context);
    const client = await clientFor(context.db, userId);
    const [followed] = await context.db
      .select({ id: dbSchema.projects.id })
      .from(dbSchema.projects)
      .where(and(eq(dbSchema.projects.userId, userId), eq(dbSchema.projects.githubProjectId, args.githubProjectId)));
    if (followed) throw conflict('You already follow that GitHub project.');

    const board = await fromGithub(() => readBoard(client, args.githubProjectId));
    if (!board) throw notFound('GitHub project');
    const field = board.fields.find((candidate) => candidate.id === args.fieldId);
    if (!field) throw badInput('Pick a single-select field of that GitHub project to take lanes from.');
    const doneOptionId = args.doneOptionId ?? defaultDoneOptionId(field);
    if (doneOptionId !== null && !field.options.some((option) => option.id === doneOptionId)) {
      throw badInput('The done lane has to be one of the field’s options.');
    }
    const items = await fromGithub(() => readItems(client, args.githubProjectId, field.name));

    return context.db.transaction(async (tx: DB) => {
      const [project] = await tx
        .insert(dbSchema.projects)
        .values({
          userId,
          name: board.title,
          githubProjectId: board.id,
          githubFieldId: field.id,
          githubUrl: board.url,
          githubSyncedAt: new Date(),
        })
        .returning();
      await applySnapshot(tx, project, { board, field, items }, doneOptionId);
      return project;
    });
  };

  mutations.syncProject = async (_parent, args, context) => {
    const project = await loadOwnedProject(context, args.id);
    if (!project.githubProjectId) throw badInput('This project does not follow a GitHub project.');
    await pullProject(context.db, project.id);
    return loadOwnedProject(context, project.id);
  };

  return attachResolvers(extendedSchema, { Query: queries, Mutation: mutations });
}

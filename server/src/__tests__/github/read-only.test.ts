import * as dbSchema from '@telos/db/schema';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { defineAbilitiesFor } from '../../auth/abilities.ts';
import { createRateLimiter } from '../../auth/rate-limit.ts';
import type { Context } from '../../core/context.ts';
import { pullProject } from '../../github/pull.ts';
import { createGraphQLHandler } from '../../graphql/handler.ts';
import { createLoaders } from '../../graphql/loaders.ts';
import {
  authFor,
  createClient,
  createTestDb,
  createUser,
  schemaFor,
  type TestClient,
  type TestDb,
} from '../helpers.ts';
import { type FakeGithub, startFakeGithub } from './fake-github.ts';

// For now a project that follows GitHub changes only by a pull: its board is GitHub's, and agents may not
// work it. What is telos's own (acceptance, due dates, labels, notes, a lane's agent and limits) stays a
// person's to change.

const REFUSED = /follows a GitHub project, so its board changes on GitHub/;

let github: FakeGithub;
let db: TestDb;
let userId: string;
let client: TestClient;
let projectId: string;
let todoId: string;
let lanes: dbSchema.Lane[];

beforeAll(async () => {
  github = await startFakeGithub();
  process.env.GITHUB_API_URL = github.url;
});

afterAll(async () => {
  delete process.env.GITHUB_API_URL;
  await github.close();
});

beforeEach(async () => {
  github.tokens.clear();
  github.tokens.set('ghp_good', { login: 'octo', scopes: ['project'] });
  github.organizations = new Map();
  github.pageSize = 100;
  github.projects = [
    {
      id: 'P_board',
      number: 1,
      title: 'Roadmap',
      owner: 'octo',
      closed: false,
      fields: [
        {
          id: 'F_status',
          name: 'Status',
          options: [
            { id: 'todo', name: 'Todo' },
            { id: 'done', name: 'Done' },
          ],
        },
      ],
      items: [
        {
          id: 'I_1',
          archived: false,
          values: { Status: 'todo' },
          content: { __typename: 'Issue', id: 'ISSUE_1', title: 'Fix it', body: '', url: 'https://x/1' },
        },
      ],
    },
  ];
  db = await createTestDb();
  userId = await createUser(db, 'owner@example.com');
  client = createClient(db, userId, { ai: true });
  await db.insert(dbSchema.githubConnections).values({ userId, token: 'ghp_good', login: 'octo', scopes: ['project'] });
  projectId = (
    await client.expectOk(`mutation { followGithubProject(githubProjectId: "P_board", fieldId: "F_status") { id } }`)
  ).followGithubProject.id;
  lanes = await db
    .select()
    .from(dbSchema.lanes)
    .where(eq(dbSchema.lanes.projectId, projectId))
    .orderBy(asc(dbSchema.lanes.position));
  [{ id: todoId }] = await db.select({ id: dbSchema.todos.id }).from(dbSchema.todos);
});

/**
 * Sends an operation through the API's own handler, which answers errors as a person sees them.
 *
 * @returns The first error, or undefined.
 */
async function viaApi(
  query: string,
  variables: Record<string, unknown>,
): Promise<{ message: string; extensions: { code?: string } } | undefined> {
  const actor = { kind: 'user' as const, userId };
  const context: Context = {
    db,
    auth: authFor(db),
    userId,
    actor,
    ability: defineAbilitiesFor(actor),
    loaders: createLoaders(db),
    headers: new Headers(),
    ip: '127.0.0.1',
    limiter: createRateLimiter(),
  };
  const yoga = createGraphQLHandler(schemaFor(db, true).schema, async () => context, db);
  const response = await yoga.fetch('http://telos.test/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const { errors } = await response.json();
  return errors?.[0];
}

const update = (set: string) =>
  `mutation ($id: UUID!) { updateTodo(set: { ${set} }, where: { id: { eq: $id } }) { id } }`;

describe('a project that follows GitHub', () => {
  it.each([
    [
      'moving a todo',
      () => [
        `mutation ($id: ID!, $lane: ID!) { moveTodo(id: $id, laneId: $lane) { id } }`,
        { id: todoId, lane: lanes[0].id },
      ],
    ],
    ['completing one', () => [`mutation ($id: ID!) { completeTodo(id: $id) { id } }`, { id: todoId }]],
    ['retitling one', () => [update('title: "New"'), { id: todoId }]],
    ['rewriting its description', () => [update('notes: "New"'), { id: todoId }]],
    [
      'archiving one',
      () => [`mutation ($id: UUID!) { deleteTodo(where: { id: { eq: $id } }) { id } }`, { id: todoId }],
    ],
    [
      'adding one',
      () => [`mutation ($p: UUID!) { createTodo(values: { projectId: $p, title: "T" }) { id } }`, { p: projectId }],
    ],
    [
      'adding a lane',
      () => [`mutation ($p: UUID!) { createLane(values: { projectId: $p, name: "L" }) { id } }`, { p: projectId }],
    ],
    [
      'renaming a lane',
      () => [
        `mutation ($id: UUID!) { updateLane(set: { name: "L" }, where: { id: { eq: $id } }) { id } }`,
        { id: lanes[1].id },
      ],
    ],
  ] as Array<[string, () => [string, Record<string, unknown>]]>)('refuses %s', async (_what, call) => {
    const [mutation, variables] = call();
    const error = await viaApi(mutation, variables);
    expect(error?.message).toMatch(REFUSED);
    expect(error?.extensions.code).toBe('BAD_USER_INPUT');
  });

  it('refuses turning AI on, which would let routes move what GitHub moves back', async () => {
    await db.update(dbSchema.users).set({ aiEnabled: true }).where(eq(dbSchema.users.id, userId));
    const error = await viaApi(`mutation ($p: ID!) { setProjectAiEnabled(projectId: $p, enabled: true) { id } }`, {
      p: projectId,
    });
    expect(error?.message).toMatch(/Agents cannot work a project that follows GitHub yet/);
  });

  it('leaves what is telos’s own to a person', async () => {
    await client.expectOk(update('acceptance: "It works", dueAt: "2027-01-01T00:00:00Z"'), { id: todoId });
    await client.expectOk(
      `mutation ($id: UUID!) { updateLane(set: { wipLimit: 3, maxAttempts: 1 }, where: { id: { eq: $id } }) { id } }`,
      { id: lanes[1].id },
    );
    await client.expectOk(
      `mutation ($id: UUID!) { createTodoNote(values: { todoId: $id, body: "A thought" }) { id } }`,
      { id: todoId },
    );
  });

  it('still changes by a pull', async () => {
    github.projects[0].items[0].values.Status = 'done';
    expect(await pullProject(db, projectId)).toBeNull();
    const [todo] = await db.select().from(dbSchema.todos).where(eq(dbSchema.todos.id, todoId));
    expect(todo.completedAt).not.toBeNull();
  });

  it('can be deleted, lanes, todos and all', async () => {
    await client.expectOk(`mutation ($id: UUID!) { deleteProject(where: { id: { eq: $id } }) { id } }`, {
      id: projectId,
    });
    expect(await db.select().from(dbSchema.lanes).where(eq(dbSchema.lanes.projectId, projectId))).toEqual([]);
  });
});

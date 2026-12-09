import * as dbSchema from '@telos/db/schema';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { findFirstOpenLaneId } from '../../board/lanes.ts';
import { createClient, createTestDb, createUser, type TestClient, type TestDb } from '../helpers.ts';
import { type FakeGithub, startFakeGithub } from './fake-github.ts';

// What a person picks from to follow a GitHub project, and what ties a project, its lanes and its todos to
// GitHub, which only the sync writes.

const PROJECTS = `{ githubProjects { id title owner closed followedBy } }`;
const FIELDS = `query ($id: String!) { githubFields(githubProjectId: $id) { id name options { id name } } }`;
const CREATE_PROJECT = `mutation { createProject(values: { name: "P" }) { id } }`;

let github: FakeGithub;
let db: TestDb;
let userId: string;
let client: TestClient;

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
  github.projects = [
    {
      id: 'P_board',
      number: 3,
      title: 'Roadmap',
      owner: 'octo',
      closed: false,
      fields: [{ id: 'F_status', name: 'Status', options: [{ id: 'todo', name: 'Todo' }] }],
      items: [],
    },
  ];
  db = await createTestDb();
  userId = await createUser(db, 'owner@example.com');
  client = createClient(db, userId);
});

async function connect(): Promise<void> {
  await db.insert(dbSchema.githubConnections).values({ userId, token: 'ghp_good', login: 'octo', scopes: ['project'] });
}

describe('choosing a GitHub project to follow', () => {
  it('asks the person to connect GitHub first', async () => {
    const error = await client.expectError(PROJECTS);
    expect(error.code).toBe('BAD_USER_INPUT');
    expect(error.message).toMatch(/Connect GitHub in Settings first/);
  });

  it('lists the projects the connection sees, and which the person already follows', async () => {
    await connect();
    expect((await client.expectOk(PROJECTS)).githubProjects).toEqual([
      { id: 'P_board', title: 'Roadmap', owner: 'octo', closed: false, followedBy: null },
    ]);
    const projectId = (await client.expectOk(CREATE_PROJECT)).createProject.id;
    await db.update(dbSchema.projects).set({ githubProjectId: 'P_board' }).where(eq(dbSchema.projects.id, projectId));
    expect((await client.expectOk(PROJECTS)).githubProjects[0].followedBy).toBe(projectId);
  });

  it('lists a project’s single-select fields to take lanes from', async () => {
    await connect();
    expect((await client.expectOk(FIELDS, { id: 'P_board' })).githubFields).toEqual([
      { id: 'F_status', name: 'Status', options: [{ id: 'todo', name: 'Todo' }] },
    ]);
    expect((await client.expectError(FIELDS, { id: 'P_elsewhere' })).code).toBe('NOT_FOUND');
  });

  it('says what to do when GitHub no longer accepts the token', async () => {
    await connect();
    github.tokens.clear();
    expect((await client.expectError(PROJECTS)).message).toMatch(/Connect GitHub again in Settings/);
  });
});

describe('what ties a project to GitHub', () => {
  let projectId: string;
  let laneId: string;
  let todoId: string;

  beforeEach(async () => {
    projectId = (await client.expectOk(CREATE_PROJECT)).createProject.id;
    [{ id: laneId }] = await db
      .select({ id: dbSchema.lanes.id })
      .from(dbSchema.lanes)
      .where(eq(dbSchema.lanes.projectId, projectId));
    todoId = (
      await client.expectOk(`mutation ($p: UUID!) { createTodo(values: { projectId: $p, title: "T" }) { id } }`, {
        p: projectId,
      })
    ).createTodo.id;
  });

  it.each([
    [
      'a project’s',
      `mutation ($id: UUID!) { updateProject(set: { githubProjectId: "P" }, where: { id: { eq: $id } }) { id } }`,
      () => projectId,
    ],
    [
      'a lane’s option',
      `mutation ($id: UUID!) { updateLane(set: { githubOptionId: "o" }, where: { id: { eq: $id } }) { id } }`,
      () => laneId,
    ],
    [
      'a lane’s retirement',
      `mutation ($id: UUID!) { updateLane(set: { retiredAt: "2026-01-01T00:00:00Z" }, where: { id: { eq: $id } }) { id } }`,
      () => laneId,
    ],
    [
      'a todo’s item',
      `mutation ($id: UUID!) { updateTodo(set: { githubUrl: "https://x" }, where: { id: { eq: $id } }) { id } }`,
      () => todoId,
    ],
  ])('is the sync’s to write, not the API’s: %s', async (_what, mutation, id) => {
    const error = await client.expectError(mutation, { id: id() });
    expect(error.code).toBe('BAD_USER_INPUT');
    expect(error.message).toMatch(/kept by the sync/);
  });

  it('can be read', async () => {
    const read = await client.expectOk(
      `query ($id: UUID!) { project(where: { id: { eq: $id } }) { githubProjectId githubUrl githubSyncedAt githubSyncError } }`,
      { id: projectId },
    );
    expect(read.project).toEqual({
      githubProjectId: null,
      githubUrl: null,
      githubSyncedAt: null,
      githubSyncError: null,
    });
  });

  it('leaves a retired lane out of where todos go', async () => {
    await db.update(dbSchema.lanes).set({ retiredAt: new Date() }).where(eq(dbSchema.lanes.id, laneId));
    expect(await findFirstOpenLaneId(db, projectId)).not.toBe(laneId);
  });
});

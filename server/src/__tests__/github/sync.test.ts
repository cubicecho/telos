import * as dbSchema from '@telos/db/schema';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { syncAll } from '../../github/sync.ts';
import { createClient, createTestDb, createUser, type TestClient, type TestDb } from '../helpers.ts';
import { type FakeGithub, type FakeProject, startFakeGithub } from './fake-github.ts';

// Keeping followed projects in step with GitHub: every one at each sync, or one now on request.

const FOLLOW = `mutation ($id: String!) { followGithubProject(githubProjectId: $id, fieldId: "F_status") { id } }`;
const SYNC = `mutation ($id: UUID!) { syncProject(id: $id) { id githubSyncedAt githubSyncError } }`;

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

function board(id: string): FakeProject {
  return {
    id,
    number: 1,
    title: `Board ${id}`,
    owner: 'octo',
    closed: false,
    fields: [{ id: 'F_status', name: 'Status', options: [{ id: 'todo', name: 'Todo' }] }],
    items: [],
  };
}

beforeEach(async () => {
  github.tokens.clear();
  github.tokens.set('ghp_good', { login: 'octo', scopes: ['project'] });
  github.organizations = new Map();
  github.pageSize = 100;
  github.projects = [board('P_one'), board('P_two')];
  db = await createTestDb();
  userId = await createUser(db, 'owner@example.com');
  client = createClient(db, userId);
  await db.insert(dbSchema.githubConnections).values({ userId, token: 'ghp_good', login: 'octo', scopes: ['project'] });
});

async function follow(id: string): Promise<string> {
  return (await client.expectOk(FOLLOW, { id })).followGithubProject.id;
}

async function titles(): Promise<string[]> {
  const todos: Array<{ title: string }> = await db.select({ title: dbSchema.todos.title }).from(dbSchema.todos);
  return todos.map((todo) => todo.title).sort();
}

const issue = (id: string) => ({
  id,
  archived: false,
  values: { Status: 'todo' },
  content: { __typename: 'Issue' as const, id: `ISSUE_${id}`, title: id, body: '', url: `https://x/${id}` },
});

describe('syncing projects that follow GitHub', () => {
  it('pulls every followed project that is not archived', async () => {
    await follow('P_one');
    const archived = await follow('P_two');
    await db.update(dbSchema.projects).set({ archivedAt: new Date() }).where(eq(dbSchema.projects.id, archived));
    github.projects[0].items.push(issue('one'));
    github.projects[1].items.push(issue('two'));
    expect(await syncAll(db, () => {})).toEqual({ pulled: 1, failed: 0 });
    expect(await titles()).toEqual(['one']);
  });

  it('carries on past a project it cannot pull, and says which', async () => {
    await follow('P_one');
    await follow('P_two');
    github.projects = [github.projects[1]];
    github.projects[0].items.push(issue('two'));
    const said: string[] = [];
    expect(await syncAll(db, (text) => said.push(text))).toEqual({ pulled: 1, failed: 1 });
    expect(said).toEqual([expect.stringMatching(/could not pull project .*: The GitHub project is gone/)]);
    expect(await titles()).toEqual(['two']);
  });

  it('pulls one project now on request', async () => {
    const projectId = await follow('P_one');
    github.projects[0].items.push(issue('now'));
    const synced = (await client.expectOk(SYNC, { id: projectId })).syncProject;
    expect(synced).toMatchObject({ id: projectId, githubSyncError: null, githubSyncedAt: expect.any(Date) });
    expect(await titles()).toEqual(['now']);
  });

  it('answers with why a pull on request could not read GitHub', async () => {
    const projectId = await follow('P_one');
    github.tokens.clear();
    const synced = (await client.expectOk(SYNC, { id: projectId })).syncProject;
    expect(synced.githubSyncError).toMatch(/Connect GitHub again in Settings/);
  });

  it('refuses a project that follows none, and someone else’s', async () => {
    const local = (await client.expectOk(`mutation { createProject(values: { name: "Mine" }) { id } }`)).createProject
      .id;
    expect((await client.expectError(SYNC, { id: local })).code).toBe('BAD_USER_INPUT');
    const projectId = await follow('P_one');
    const other = createClient(db, await createUser(db, 'other@example.com'));
    expect((await other.expectError(SYNC, { id: projectId })).code).toBe('NOT_FOUND');
  });
});

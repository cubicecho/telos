import * as dbSchema from '@telos/db/schema';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NO_STATUS, pullProject } from '../../github/pull.ts';
import { createClient, createTestDb, createUser, type TestClient, type TestDb } from '../helpers.ts';
import { type FakeGithub, type FakeItem, type FakeProject, startFakeGithub } from './fake-github.ts';

// Following a GitHub project and pulling it: GitHub's options are the lanes and its items the todos, and
// each pull makes telos match, as the `github` actor, writing nothing that is already so.

const FOLLOW = `mutation ($id: String!, $field: String!, $done: String) {
  followGithubProject(githubProjectId: $id, fieldId: $field, doneOptionId: $done) { id name githubUrl }
}`;

let github: FakeGithub;
let db: TestDb;
let userId: string;
let client: TestClient;
let board: FakeProject;

beforeAll(async () => {
  github = await startFakeGithub();
  process.env.GITHUB_API_URL = github.url;
});

afterAll(async () => {
  delete process.env.GITHUB_API_URL;
  await github.close();
});

function item(id: string, status: string | null, overrides: Partial<FakeItem> = {}): FakeItem {
  return {
    id,
    archived: false,
    values: status ? { Status: status } : {},
    content: {
      __typename: 'Issue',
      id: `ISSUE_${id}`,
      title: `Issue ${id}`,
      body: `About ${id}`,
      url: `https://x/${id}`,
    },
    ...overrides,
  };
}

beforeEach(async () => {
  github.tokens.clear();
  github.tokens.set('ghp_good', { login: 'octo', scopes: ['project'] });
  github.organizations = new Map();
  github.pageSize = 100;
  board = {
    id: 'P_board',
    number: 7,
    title: 'Roadmap',
    owner: 'octo',
    closed: false,
    fields: [
      {
        id: 'F_status',
        name: 'Status',
        options: [
          { id: 'todo', name: 'Todo' },
          { id: 'doing', name: 'In progress' },
          { id: 'done', name: 'Done' },
        ],
      },
    ],
    items: [
      item('1', 'todo'),
      item('2', 'doing'),
      item('3', 'done'),
      item('4', null, { content: { __typename: 'DraftIssue', id: 'DRAFT_4', title: 'An idea', body: '' } }),
      item('5', 'todo', { archived: true }),
    ],
  };
  github.projects = [board];
  db = await createTestDb();
  userId = await createUser(db, 'owner@example.com');
  client = createClient(db, userId);
  await db.insert(dbSchema.githubConnections).values({ userId, token: 'ghp_good', login: 'octo', scopes: ['project'] });
});

async function follow(): Promise<string> {
  return (await client.expectOk(FOLLOW, { id: 'P_board', field: 'F_status' })).followGithubProject.id;
}

async function lanesOf(projectId: string): Promise<dbSchema.Lane[]> {
  return db
    .select()
    .from(dbSchema.lanes)
    .where(eq(dbSchema.lanes.projectId, projectId))
    .orderBy(asc(dbSchema.lanes.position));
}

async function todoOf(itemId: string): Promise<dbSchema.Todo> {
  const [todo] = await db.select().from(dbSchema.todos).where(eq(dbSchema.todos.githubItemId, itemId));
  return todo;
}

async function laneNameOf(itemId: string): Promise<string | undefined> {
  const { laneId } = await todoOf(itemId);
  if (!laneId) return undefined;
  const [lane] = await db.select().from(dbSchema.lanes).where(eq(dbSchema.lanes.id, laneId));
  return lane?.name;
}

async function events(): Promise<dbSchema.TodoEvent[]> {
  return db.select().from(dbSchema.todoEvents).orderBy(asc(dbSchema.todoEvents.at));
}

describe('following a GitHub project', () => {
  it('makes a project named as it is, with a lane per option after No status, and Done done', async () => {
    const projectId = await follow();
    const [project] = await db.select().from(dbSchema.projects).where(eq(dbSchema.projects.id, projectId));
    expect(project).toMatchObject({
      name: 'Roadmap',
      githubProjectId: 'P_board',
      githubFieldId: 'F_status',
      aiEnabled: false,
    });
    expect((await lanesOf(projectId)).map((lane) => [lane.name, lane.githubOptionId, lane.isDone])).toEqual([
      [NO_STATUS, null, false],
      ['Todo', 'todo', false],
      ['In progress', 'doing', false],
      ['Done', 'done', true],
    ]);
  });

  it('makes a todo of each item, in its option’s lane, done in Done and archived when archived', async () => {
    await follow();
    expect(await laneNameOf('1')).toBe('Todo');
    expect(await laneNameOf('2')).toBe('In progress');
    expect(await laneNameOf('3')).toBe('Done');
    expect(await laneNameOf('4')).toBe(NO_STATUS);
    expect(await todoOf('1')).toMatchObject({
      title: 'Issue 1',
      notes: 'About 1',
      completedAt: null,
      archivedAt: null,
      githubContentId: 'ISSUE_1',
      githubContentKind: 'issue',
      githubUrl: 'https://x/1',
    });
    expect((await todoOf('3')).completedAt).not.toBeNull();
    expect(await todoOf('4')).toMatchObject({
      title: 'An idea',
      notes: null,
      githubContentKind: 'draft',
      githubUrl: null,
    });
    expect((await todoOf('5')).archivedAt).not.toBeNull();
  });

  it('says GitHub made them', async () => {
    await follow();
    const made = await events();
    expect(made.length).toBeGreaterThan(0);
    expect(new Set(made.map((event) => event.actorKind))).toEqual(new Set(['github']));
  });

  it('marks the option the person chose as done', async () => {
    const projectId = (await client.expectOk(FOLLOW, { id: 'P_board', field: 'F_status', done: 'doing' }))
      .followGithubProject.id;
    expect((await lanesOf(projectId)).filter((lane) => lane.isDone).map((lane) => lane.name)).toEqual(['In progress']);
  });

  it('refuses to follow a project twice, a field it does not have, or one it cannot see', async () => {
    await follow();
    expect((await client.expectError(FOLLOW, { id: 'P_board', field: 'F_status' })).code).toBe('CONFLICT');
    github.projects.push({ ...board, id: 'P_other', items: [] });
    expect((await client.expectError(FOLLOW, { id: 'P_other', field: 'F_nope' })).code).toBe('BAD_USER_INPUT');
    expect((await client.expectError(FOLLOW, { id: 'P_unseen', field: 'F_status' })).code).toBe('NOT_FOUND');
  });

  it('reads every page of items', async () => {
    github.pageSize = 2;
    await follow();
    expect(await db.select().from(dbSchema.todos)).toHaveLength(5);
  });
});

describe('pulling a project that follows GitHub', () => {
  let projectId: string;

  beforeEach(async () => {
    projectId = await follow();
  });

  it('writes nothing when nothing changed on GitHub', async () => {
    const before = await events();
    const lanesBefore = await lanesOf(projectId);
    expect(await pullProject(db, projectId)).toBeNull();
    expect(await events()).toEqual(before);
    expect(await lanesOf(projectId)).toEqual(lanesBefore);
  });

  it('moves a todo its item moved, and completes it in Done, as GitHub', async () => {
    board.items[0].values.Status = 'done';
    await pullProject(db, projectId);
    expect(await laneNameOf('1')).toBe('Done');
    expect((await todoOf('1')).completedAt).not.toBeNull();
    expect((await events()).at(-1)).toMatchObject({ kind: 'complete', actorKind: 'github' });

    board.items[0].values.Status = 'doing';
    await pullProject(db, projectId);
    expect(await laneNameOf('1')).toBe('In progress');
    expect((await todoOf('1')).completedAt).toBeNull();
  });

  it('takes an item’s new title and body', async () => {
    board.items[1].content.title = 'Renamed';
    board.items[1].content.body = 'Now with more';
    await pullProject(db, projectId);
    expect(await todoOf('2')).toMatchObject({ title: 'Renamed', notes: 'Now with more' });
    expect((await events()).at(-1)).toMatchObject({ kind: 'edit', fields: ['title', 'notes'], actorKind: 'github' });
  });

  it('archives a todo whose item was archived or taken off the project, and restores one brought back', async () => {
    board.items[0].archived = true;
    board.items.splice(1, 1);
    board.items[3].archived = false;
    await pullProject(db, projectId);
    expect((await todoOf('1')).archivedAt).not.toBeNull();
    expect((await todoOf('2')).archivedAt).not.toBeNull();
    expect((await todoOf('5')).archivedAt).toBeNull();
  });

  it('adds a todo for an item added on GitHub', async () => {
    board.items.push(item('6', 'doing'));
    await pullProject(db, projectId);
    expect(await laneNameOf('6')).toBe('In progress');
  });

  it('renames and reorders lanes as their options are, keeping each lane', async () => {
    const before = await lanesOf(projectId);
    board.fields[0].options = [
      { id: 'doing', name: 'Doing' },
      { id: 'todo', name: 'Todo' },
      { id: 'done', name: 'Done' },
    ];
    await pullProject(db, projectId);
    const after = await lanesOf(projectId);
    expect(after.map((lane) => lane.name)).toEqual([NO_STATUS, 'Doing', 'Todo', 'Done']);
    expect(after.find((lane) => lane.githubOptionId === 'doing')?.id).toBe(
      before.find((lane) => lane.githubOptionId === 'doing')?.id,
    );
  });

  it('retires a lane whose option went, keeping it, and its todos go where GitHub left their items', async () => {
    const doing = (await lanesOf(projectId)).find((lane) => lane.githubOptionId === 'doing');
    board.fields[0].options = board.fields[0].options.filter((option) => option.id !== 'doing');
    delete board.items[1].values.Status;
    await pullProject(db, projectId);
    const [retired] = await db
      .select()
      .from(dbSchema.lanes)
      .where(eq(dbSchema.lanes.id, doing?.id as string));
    expect(retired.retiredAt).not.toBeNull();
    expect(await laneNameOf('2')).toBe(NO_STATUS);
  });

  it('retires the done lane too, leaving the project with none', async () => {
    board.fields[0].options = board.fields[0].options.filter((option) => option.id !== 'done');
    delete board.items[2].values.Status;
    await pullProject(db, projectId);
    expect((await lanesOf(projectId)).filter((lane) => lane.isDone)).toEqual([]);
    expect((await todoOf('3')).completedAt).toBeNull();
  });

  it('says why it could not pull, and changes nothing', async () => {
    const before = await events();
    github.tokens.clear();
    expect(await pullProject(db, projectId)).toMatch(/Connect GitHub again in Settings/);
    const [project] = await db.select().from(dbSchema.projects).where(eq(dbSchema.projects.id, projectId));
    expect(project.githubSyncError).toMatch(/Connect GitHub again/);
    expect(await events()).toEqual(before);
  });

  it('says when the lanes’ field is gone from the GitHub project', async () => {
    board.fields = [];
    expect(await pullProject(db, projectId)).toMatch(/field this project takes its lanes from is gone/);
  });

  it('clears the error once a pull works again', async () => {
    github.tokens.clear();
    await pullProject(db, projectId);
    github.tokens.set('ghp_good', { login: 'octo', scopes: ['project'] });
    expect(await pullProject(db, projectId)).toBeNull();
    const [project] = await db.select().from(dbSchema.projects).where(eq(dbSchema.projects.id, projectId));
    expect(project.githubSyncError).toBeNull();
    expect(project.githubSyncedAt).not.toBeNull();
  });
});

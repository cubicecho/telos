import * as dbSchema from '@telos/db/schema';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createClient, createTestDb, createUser, type TestClient, type TestDb } from '../helpers.ts';
import { type FakeGithub, startFakeGithub } from './fake-github.ts';

// An account's GitHub connection: a classic token, checked with GitHub before it is kept, and never read
// back through the API.

const CONNECTION = `{ githubConnection { login scopes seesPrivateRepos connectedAt } }`;
const SET = `mutation ($token: String!) { setGithubToken(token: $token) { login scopes seesPrivateRepos } }`;
const REMOVE = `mutation { removeGithubConnection }`;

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
  db = await createTestDb();
  userId = await createUser(db, 'owner@example.com');
  client = createClient(db, userId);
});

describe('a GitHub connection', () => {
  it('keeps a classic token with the project scope, and says whose it is', async () => {
    github.tokens.set('ghp_good', { login: 'octo', scopes: ['project', 'repo'] });
    const set = (await client.expectOk(SET, { token: ' ghp_good ' })).setGithubToken;
    expect(set).toEqual({ login: 'octo', scopes: ['project', 'repo'], seesPrivateRepos: true });

    const [row] = await db.select().from(dbSchema.githubConnections);
    expect(row).toMatchObject({ userId, token: 'ghp_good', login: 'octo' });
    expect((await client.expectOk(CONNECTION)).githubConnection).toMatchObject({ login: 'octo' });
  });

  it('says when private repositories are hidden from the token', async () => {
    github.tokens.set('ghp_public', { login: 'octo', scopes: ['project'] });
    expect((await client.expectOk(SET, { token: 'ghp_public' })).setGithubToken.seesPrivateRepos).toBe(false);
  });

  it('replaces the token it had', async () => {
    github.tokens.set('ghp_one', { login: 'octo', scopes: ['project'] });
    github.tokens.set('ghp_two', { login: 'octo-two', scopes: ['project'] });
    await client.expectOk(SET, { token: 'ghp_one' });
    await client.expectOk(SET, { token: 'ghp_two' });
    const rows = await db.select().from(dbSchema.githubConnections);
    expect(rows).toEqual([expect.objectContaining({ token: 'ghp_two', login: 'octo-two' })]);
  });

  it('refuses a token GitHub does not accept', async () => {
    const error = await client.expectError(SET, { token: 'ghp_wrong' });
    expect(error.code).toBe('BAD_USER_INPUT');
    expect(error.message).toMatch(/did not accept/);
  });

  it('refuses a fine-grained token, which lists no scopes', async () => {
    github.tokens.set('github_pat_fine', { login: 'octo' });
    expect((await client.expectError(SET, { token: 'github_pat_fine' })).message).toMatch(/not a classic token/);
  });

  it('refuses a token without the project scope', async () => {
    github.tokens.set('ghp_read', { login: 'octo', scopes: ['read:project', 'repo'] });
    expect((await client.expectError(SET, { token: 'ghp_read' })).message).toMatch(/needs the project scope/);
    expect(await db.select().from(dbSchema.githubConnections)).toEqual([]);
  });

  it('is forgotten on request', async () => {
    github.tokens.set('ghp_good', { login: 'octo', scopes: ['project'] });
    await client.expectOk(SET, { token: 'ghp_good' });
    expect((await client.expectOk(REMOVE)).removeGithubConnection).toBe(true);
    expect((await client.expectOk(CONNECTION)).githubConnection).toBeNull();
    expect((await client.expectOk(REMOVE)).removeGithubConnection).toBe(false);
  });

  it('is each account’s own', async () => {
    github.tokens.set('ghp_good', { login: 'octo', scopes: ['project'] });
    await client.expectOk(SET, { token: 'ghp_good' });
    const other = createClient(db, await createUser(db, 'other@example.com'));
    expect((await other.expectOk(CONNECTION)).githubConnection).toBeNull();
    expect((await other.expectOk(REMOVE)).removeGithubConnection).toBe(false);
  });

  it('never shows the token, nor its table, through the API', async () => {
    const error = await client.expectError(`{ githubConnections { token } }`);
    expect(error.message).toMatch(/Cannot query field/);
  });
});

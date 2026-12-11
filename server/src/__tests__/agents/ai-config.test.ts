import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import * as dbSchema from '@telos/db/schema';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeEach, describe, expect, it } from 'vitest';
import { type Board, createBoard, FINISH, runnerClient } from '../board.ts';
import { createClient, createTestDb, type TestClient, type TestDb } from '../helpers.ts';

// The account's AI config: the one model every run uses, set in Settings, handed to the runner with every
// claim, and never read back with its key.

const READ = `query {
  aiConfig {
    id baseUrl model temperature maxTokens contextLength maxToolIterations toolDiscovery
    toolSelectModel reasoningEffort requestTimeoutSeconds maxRetries mcpServerSlugs toolsOff hasApiKey
    resolved { baseUrl model temperature maxTokens maxToolIterations toolDiscovery requestTimeoutSeconds maxRetries }
  }
}`;
const SET = `mutation ($values: AiConfigInput!) {
  setAiConfig(values: $values) {
    baseUrl model temperature maxTokens maxRetries mcpServerSlugs toolsOff hasApiKey resolved { model temperature maxTokens }
  }
}`;
const SET_KEY = `mutation ($apiKey: String) { setAiConfigApiKey(apiKey: $apiKey) { hasApiKey baseUrl } }`;
const CLAIM_AI = `mutation ($todoId: ID!, $laneId: ID!) {
  claimRun(todoId: $todoId, laneId: $laneId) {
    runId
    ai {
      config {
        baseUrl model remoteAgent apiKey temperature maxTokens contextLength maxToolIterations toolDiscovery
        toolSelectModel reasoningEffort reasoningReplay requestTimeoutSeconds maxRetries
      }
      prompt
    }
  }
}`;

let db: TestDb;
let board: Board;
let runner: TestClient;

/** A fresh board, for the API's tests; the migration's builds its own database. */
async function setUp(): Promise<void> {
  db = await createTestDb();
  board = await createBoard(db, 'owner@example.com');
  runner = runnerClient(db);
}

/** Claims a new todo in the board's worked lane, and ends the run so the lane is free again. */
async function claimed(title: string) {
  const todoId = await board.addTodo(title);
  const { claimRun } = await runner.expectOk(CLAIM_AI, { todoId, laneId: board.lanes[0].id });
  await runner.expectOk(FINISH, { id: claimRun.runId, result: { status: 'ERROR', error: 'model unreachable' } });
  return claimRun;
}

describe('aiConfig', () => {
  beforeEach(setUp);

  it('reads as blank, over agent-core’s own, before anything is set', async () => {
    const fresh = await createUserWithAi('fresh@example.com');
    const { aiConfig } = await fresh.client.expectOk(READ);
    expect(aiConfig).toMatchObject({
      id: fresh.userId,
      baseUrl: null,
      model: null,
      temperature: null,
      mcpServerSlugs: null,
      toolsOff: null,
      hasApiKey: false,
      resolved: { baseUrl: '', model: '', temperature: 0.7, maxTokens: 0, toolDiscovery: false, maxRetries: 0 },
    });
    expect(aiConfig.resolved.requestTimeoutSeconds).toBeNull();
  });

  it('reads back what the board set', async () => {
    const { aiConfig } = await board.person.expectOk(READ);
    expect(aiConfig).toMatchObject({
      id: board.userId,
      baseUrl: 'http://llm.test/v1',
      model: 'tiny',
      hasApiKey: true,
      resolved: { baseUrl: 'http://llm.test/v1', model: 'tiny' },
    });
  });

  it('stores the whole config, trimmed, with zero kept and blank as null', async () => {
    const { setAiConfig } = await board.person.expectOk(SET, {
      values: { baseUrl: ' http://llm.local/v1 ', model: 'qwen', temperature: 0, maxTokens: 0, maxRetries: 3 },
    });
    expect(setAiConfig).toMatchObject({
      baseUrl: 'http://llm.local/v1',
      model: 'qwen',
      temperature: 0,
      maxTokens: 0,
      maxRetries: 3,
      resolved: { model: 'qwen', temperature: 0, maxTokens: 0 },
    });
    // A save is the whole config: what is left out is cleared.
    const again = (await board.person.expectOk(SET, { values: { model: '  ' } })).setAiConfig;
    expect(again).toMatchObject({ baseUrl: null, model: null, temperature: null, maxRetries: null });
  });

  it('stores a reasoning effort, which the runner is handed', async () => {
    await board.person.expectOk(SET, {
      values: { baseUrl: 'http://llm.local/v1', model: 'tiny', reasoningEffort: ' high ' },
    });
    const { aiConfig } = await board.person.expectOk(
      'query { aiConfig { reasoningEffort resolved { reasoningEffort } builtIn { reasoningEffort } } }',
    );
    expect(aiConfig).toEqual({
      reasoningEffort: 'high',
      resolved: { reasoningEffort: 'high' },
      builtIn: { reasoningEffort: '' },
    });
    expect((await claimed('Think hard')).ai.config.reasoningEffort).toBe('high');
  });

  it('stores a reasoning replay, which the runner is handed, and refuses one it does not know', async () => {
    const { aiConfig: blank } = await board.person.expectOk(
      'query { aiConfig { reasoningReplay resolved { reasoningReplay } } }',
    );
    expect(blank).toEqual({ reasoningReplay: null, resolved: { reasoningReplay: 'all' } });

    await board.person.expectOk(SET, {
      values: { baseUrl: 'http://llm.local/v1', model: 'tiny', reasoningReplay: 'tool-loop' },
    });
    expect((await claimed('Think quietly')).ai.config.reasoningReplay).toBe('tool-loop');

    const wrong = await board.person.expectError(SET, { values: { reasoningReplay: 'sometimes' } });
    expect(wrong.code).toBe('BAD_USER_INPUT');
    expect(wrong.message).toMatch(/reasoningReplay/);
  });

  it('refuses a value the runner would drop', async () => {
    const hot = await board.person.expectError(SET, { values: { temperature: 5 } });
    expect(hot.code).toBe('BAD_USER_INPUT');
    expect(hot.message).toMatch(/temperature/);
    const none = await board.person.expectError(SET, { values: { maxToolIterations: 0 } });
    expect(none.code).toBe('BAD_USER_INPUT');
  });

  it('keeps the key write-only, and apart from the rest', async () => {
    await board.person.expectOk(SET, { values: { baseUrl: 'http://llm.local/v1' } });
    expect((await board.person.expectOk(SET_KEY, { apiKey: ' sk-default ' })).setAiConfigApiKey).toEqual({
      hasApiKey: true,
      baseUrl: 'http://llm.local/v1',
    });
    // Saving the rest leaves the key alone.
    expect((await board.person.expectOk(SET, { values: { model: 'm' } })).setAiConfig.hasApiKey).toBe(true);
    const asked = await board.person.expectError(`query { aiConfig { apiKey } }`);
    expect(asked.message).toMatch(/apiKey/);
    expect((await board.person.expectOk(SET_KEY, { apiKey: null })).setAiConfigApiKey.hasApiKey).toBe(false);
  });

  it('can be keyed before anything else is set', async () => {
    const fresh = await createUserWithAi('fresh@example.com');
    expect((await fresh.client.expectOk(SET_KEY, { apiKey: 'sk-first' })).setAiConfigApiKey).toEqual({
      hasApiKey: true,
      baseUrl: null,
    });
  });

  it('stores the MCP servers runs reach: null for every one, a list deduplicated and trimmed', async () => {
    expect((await board.person.expectOk(SET, { values: { model: 'm' } })).setAiConfig.mcpServerSlugs).toBeNull();
    const { setAiConfig } = await board.person.expectOk(SET, {
      values: { model: 'm', mcpServerSlugs: [' docs ', 'files', 'docs'] },
    });
    expect(setAiConfig.mcpServerSlugs).toEqual(['docs', 'files']);
    expect((await board.person.expectOk(SET, { values: { mcpServerSlugs: [] } })).setAiConfig.mcpServerSlugs).toEqual(
      [],
    );
  });

  it('stores the door tools runs have off, refusing a name the door lacks or one given twice', async () => {
    expect((await board.person.expectOk(SET, { values: { model: 'm' } })).setAiConfig.toolsOff).toBeNull();
    const { setAiConfig } = await board.person.expectOk(SET, { values: { toolsOff: ['move_todo', 'delete_todo'] } });
    expect(setAiConfig.toolsOff).toEqual(['move_todo', 'delete_todo']);

    const unknown = await board.person.expectError(SET, { values: { toolsOff: ['move_todo', 'teleport'] } });
    expect(unknown.code).toBe('BAD_USER_INPUT');
    expect(unknown.message).toMatch(/teleport/);
    const twice = await board.person.expectError(SET, { values: { toolsOff: ['move_todo', 'move_todo'] } });
    expect(twice.code).toBe('BAD_USER_INPUT');
    expect(twice.message).toMatch(/more than once/);
  });

  it('is one account’s own', async () => {
    await board.person.expectOk(SET, { values: { model: 'mine' } });
    const other = await createUserWithAi('other@example.com');
    expect((await other.client.expectOk(READ)).aiConfig.model).toBeNull();
    expect((await board.person.expectOk(READ)).aiConfig.model).toBe('mine');
  });

  it('is closed to AI and to the runner', async () => {
    const key = createClient(db, board.userId, {
      ai: true,
      actor: { kind: 'apiKey', userId: board.userId, keyId: '00000000-0000-0000-0000-000000000000' },
    });
    expect((await key.expectError(READ)).code).toBe('FORBIDDEN');
    expect((await key.expectError(SET, { values: { model: 'x' } })).code).toBe('FORBIDDEN');
    expect((await key.expectError(SET_KEY, { apiKey: 'x' })).code).toBe('FORBIDDEN');
    expect((await runner.expectError(SET, { values: { model: 'x' } })).code).toBe('FORBIDDEN');
    expect((await runner.expectError(SET_KEY, { apiKey: 'x' })).code).toBe('FORBIDDEN');
  });

  it('is not there with AI switched off for the account', async () => {
    await db.update(dbSchema.users).set({ aiEnabled: false }).where(eq(dbSchema.users.id, board.userId));
    expect((await board.person.expectError(READ)).code).toBe('NOT_FOUND');
  });
});

describe('a run over the AI config', () => {
  beforeEach(async () => {
    await setUp();
    await board.person.expectOk(SET, {
      values: { baseUrl: 'http://llm.test/v1', model: 'big', temperature: 0.2, maxTokens: 4096 },
    });
    await board.person.expectOk(SET_KEY, { apiKey: 'sk-default' });
  });

  it('is handed the config, key included, and records its model', async () => {
    const { runId, ai } = await claimed('Work it');
    expect(ai).toEqual({
      config: {
        baseUrl: 'http://llm.test/v1',
        model: 'big',
        remoteAgent: null,
        apiKey: 'sk-default',
        temperature: 0.2,
        maxTokens: 4096,
        contextLength: null,
        maxToolIterations: null,
        toolDiscovery: null,
        toolSelectModel: null,
        reasoningEffort: null,
        reasoningReplay: null,
        requestTimeoutSeconds: null,
        maxRetries: null,
      },
      prompt: 'Do the work.',
    });
    const [run] = await db.select().from(dbSchema.runs).where(eq(dbSchema.runs.id, runId));
    expect(run.model).toBe('big');
  });

  it('carries whether the model is a remote agent', async () => {
    await board.person.expectOk(SET, {
      values: { baseUrl: 'http://router.test/v1', model: 'triage', remoteAgent: true },
    });
    const flag = async () =>
      (await board.person.expectOk('query { aiConfig { remoteAgent resolved { remoteAgent } } }')).aiConfig;
    expect(await flag()).toEqual({ remoteAgent: true, resolved: { remoteAgent: true } });
    expect((await claimed('Routed')).ai.config.remoteAgent).toBe(true);

    // A save is the whole config: left out, the flag is blank again, and resolves to not.
    await board.person.expectOk(SET, { values: { baseUrl: 'http://llm.test/v1', model: 'qwen3' } });
    expect(await flag()).toEqual({ remoteAgent: null, resolved: { remoteAgent: false } });
    expect((await claimed('Local')).ai.config.remoteAgent).toBeNull();
  });

  it('is handed no config where the account has none, and the run records no model', async () => {
    await db.delete(dbSchema.aiConfigs).where(eq(dbSchema.aiConfigs.userId, board.userId));
    const { runId, ai } = await claimed('Unset');
    expect(ai.config).toBeNull();
    const [run] = await db.select().from(dbSchema.runs).where(eq(dbSchema.runs.id, runId));
    expect(run.model).toBeNull();
  });
});

describe('the AI config migration', () => {
  const drizzleFolder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../db/drizzle');
  const folders = readdirSync(drizzleFolder).sort();

  /** Applies the migrations before the one named by `suffix`, or all of them without one. */
  async function migrateUpTo(old: ReturnType<typeof drizzle>, suffix?: string): Promise<void> {
    const at = suffix ? folders.findIndex((folder) => folder.endsWith(suffix)) : folders.length;
    expect(at).toBeGreaterThan(0);
    const some = mkdtempSync(path.join(tmpdir(), 'telos-migrations-'));
    try {
      for (const folder of folders.slice(0, at)) {
        cpSync(path.join(drizzleFolder, folder), path.join(some, folder), { recursive: true });
      }
      await migrate(old as never, { migrationsFolder: some });
    } finally {
      rmSync(some, { recursive: true, force: true });
    }
  }

  it('makes each account one config, points lanes at their agents’ prompts, and keeps one session a todo', async () => {
    const old = drizzle({ client: new PGlite('memory://') });
    await migrateUpTo(old, '_ai_config');
    const one = async (query: ReturnType<typeof sql>) => (await old.execute(query)).rows[0] as Record<string, string>;
    const user = async (email: string, instructions: string | null) =>
      (await one(sql`INSERT INTO users (email, agent_instructions) VALUES (${email}, ${instructions}) RETURNING id`))
        .id;
    const a = await user('a@example.com', 'Work runs on the homelab.');
    const b = await user('b@example.com', null);
    await user('c@example.com', null);
    const d = await user('d@example.com', null);

    await old.execute(sql`
      INSERT INTO agent_defaults (user_id, base_url, model, api_key, temperature)
      VALUES (${a}, 'http://llm.test/v1', 'big', 'sk-a', 0.2)
    `);
    const prompt = async (userId: string, name: string, body: string) =>
      (await one(sql`INSERT INTO prompts (user_id, name, body) VALUES (${userId}, ${name}, ${body}) RETURNING id`)).id;
    const worker = await prompt(a, 'Worker', 'Do the work.');
    // A prompt already named as an agent without one is, so the empty one made for it is named apart.
    await prompt(a, 'Bare', 'Something else.');
    const agent = async (
      userId: string,
      name: string,
      more: { promptId?: string; slugs?: string[]; off?: string[] },
      order: number,
    ) =>
      (
        await one(sql`
          INSERT INTO agents (user_id, name, model, prompt_id, mcp_server_slugs, tools_off, created_at)
          VALUES (${userId}, ${name}, 'own-model', ${more.promptId ?? null},
            ${more.slugs ? JSON.stringify(more.slugs) : null}::jsonb, ${more.off ? JSON.stringify(more.off) : null}::jsonb,
            now() + ${order} * interval '1 second')
          RETURNING id
        `)
      ).id;
    const idle = await agent(a, 'Idle', { promptId: worker, slugs: [], off: [] }, 0);
    const busy = await agent(a, 'Busy', { promptId: worker, slugs: ['docs'], off: ['move_todo'] }, 1);
    const bare = await agent(a, 'Bare', {}, 2);
    const theirs = await agent(b, 'Theirs', {}, 3);
    // One list set and the other null still makes a config, so its servers do not widen to every one.
    await agent(d, 'Narrow', { slugs: ['files'] }, 4);

    const project = async (userId: string) =>
      (await one(sql`INSERT INTO projects (user_id, name) VALUES (${userId}, 'P') RETURNING id`)).id;
    const pa = await project(a);
    const pb = await project(b);
    const lane = async (userId: string, projectId: string, name: string, agentId: string | null) =>
      (
        await one(sql`
          INSERT INTO lanes (user_id, project_id, name, agent_id) VALUES (${userId}, ${projectId}, ${name}, ${agentId})
          RETURNING id
        `)
      ).id;
    await lane(a, pa, 'Busy 1', busy);
    await lane(a, pa, 'Busy 2', busy);
    await lane(a, pa, 'Bare', bare);
    await lane(a, pa, 'Manual', null);
    await lane(b, pb, 'Theirs', theirs);
    await old.execute(sql`
      INSERT INTO board_templates (user_id, name, lanes)
      VALUES (${a}, 'Saved', ${JSON.stringify([
        { name: 'Busy', agentId: busy },
        { name: 'Manual', agentId: null },
      ])}::jsonb)
    `);
    const todo = (await one(sql`INSERT INTO todos (user_id, project_id, title) VALUES (${a}, ${pa}, 'T') RETURNING id`))
      .id;
    await old.execute(sql`
      INSERT INTO todo_sessions (user_id, todo_id, agent_id, opened_at) VALUES
        (${a}, ${todo}, ${busy}, now() - interval '1 hour'), (${a}, ${todo}, ${idle}, now())
    `);

    await migrateUpTo(old);

    const configs = await old.execute(sql`
      SELECT u.email, c.base_url, c.model, c.api_key, c.temperature, c.mcp_server_slugs, c.tools_off
      FROM ai_configs c JOIN users u ON u.id = c.user_id ORDER BY u.email
    `);
    // The defaults' model settings, and what the busiest agent's runs could reach; what an agent said over
    // the defaults is dropped. An account with agents and no defaults gets a row; one with neither none.
    expect(configs.rows).toEqual([
      {
        email: 'a@example.com',
        base_url: 'http://llm.test/v1',
        model: 'big',
        api_key: 'sk-a',
        temperature: 0.2,
        mcp_server_slugs: ['docs'],
        tools_off: ['move_todo'],
      },
      {
        email: 'b@example.com',
        base_url: null,
        model: null,
        api_key: null,
        temperature: null,
        mcp_server_slugs: null,
        tools_off: null,
      },
      {
        email: 'd@example.com',
        base_url: null,
        model: null,
        api_key: null,
        temperature: null,
        mcp_server_slugs: ['files'],
        tools_off: null,
      },
    ]);

    const lanes = await old.execute(sql`
      SELECT l.name, p.name AS prompt, p.body FROM lanes l LEFT JOIN prompts p ON p.id = l.prompt_id ORDER BY l.name
    `);
    expect(lanes.rows).toEqual([
      { name: 'Bare', prompt: `Bare (agent ${bare.slice(0, 8)})`, body: '' },
      { name: 'Busy 1', prompt: 'Worker', body: 'Do the work.' },
      { name: 'Busy 2', prompt: 'Worker', body: 'Do the work.' },
      { name: 'Manual', prompt: null, body: null },
      { name: 'Theirs', prompt: 'Theirs', body: '' },
    ]);
    const [template] = (await old.execute(sql`SELECT lanes FROM board_templates`)).rows as Array<{
      lanes: unknown;
    }>;
    expect(template.lanes).toEqual([
      { name: 'Busy', promptId: worker },
      { name: 'Manual', promptId: null },
    ]);
    const users = await old.execute(sql`SELECT email, base_prompt FROM users ORDER BY email`);
    expect(users.rows).toEqual([
      { email: 'a@example.com', base_prompt: 'Work runs on the homelab.' },
      { email: 'b@example.com', base_prompt: null },
      { email: 'c@example.com', base_prompt: null },
      { email: 'd@example.com', base_prompt: null },
    ]);
    // The earliest session of the todo stays.
    const sessions = await old.execute(
      sql`SELECT todo_id, opened_at < now() - interval '30 minutes' AS earliest FROM todo_sessions`,
    );
    expect(sessions.rows).toEqual([{ todo_id: todo, earliest: true }]);
    const gone = await old.execute(sql`
      SELECT table_name FROM information_schema.tables WHERE table_name IN ('agents', 'agent_defaults')
    `);
    expect(gone.rows).toEqual([]);
  });
});

/**
 * An account with AI on and no AI config yet, signed in.
 *
 * @param email Its address.
 * @returns Its id and client.
 */
async function createUserWithAi(email: string): Promise<{ userId: string; client: TestClient }> {
  const other = await createBoard(db, email);
  // The board sets a config; take it away to start from none.
  await db.delete(dbSchema.aiConfigs).where(eq(dbSchema.aiConfigs.userId, other.userId));
  return { userId: other.userId, client: other.person };
}

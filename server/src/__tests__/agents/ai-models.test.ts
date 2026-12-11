import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type Board, createBoard } from '../board.ts';
import { createClient, createTestDb, type TestDb } from '../helpers.ts';

// Picking a model: the server asks an endpoint what it serves, with the key a run would send there.

let endpoint: Server;
let baseUrl: string;
let lastAuth: string | undefined;

beforeAll(async () => {
  endpoint = createServer((request: IncomingMessage, response) => {
    lastAuth = request.headers.authorization;
    if (request.url === '/v1/models') {
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          data: [{ id: 'zeta' }, { id: 'alpha', context_length: 8192 }, { id: 'alpha' }, { nope: true }],
        }),
      );
    } else if (request.url === '/router/v1/models') {
      // ai-router's listing: each agent as a model, with its card.
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          data: [
            {
              id: 'triage',
              name: 'Triage',
              description: 'Sorts new issues',
              context_length: 32768,
              agent_core: { kind: 'agent', prompt: [{ name: 'persona' }, { name: 'rules', allowedModes: [] }] },
            },
            { id: 'qwen3', context_length: 8192 },
          ],
        }),
      );
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise<void>((resolve) => endpoint.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}/v1`;
});

afterAll(() => new Promise<void>((resolve) => endpoint.close(() => resolve())));

let db: TestDb;
let board: Board;

beforeEach(async () => {
  db = await createTestDb();
  board = await createBoard(db, 'owner@example.com');
  lastAuth = undefined;
});

const MODELS = `query ($baseUrl: String!, $apiKey: String) {
  aiModels(baseUrl: $baseUrl, apiKey: $apiKey) { id contextLength }
}`;
const SET = `mutation ($values: AiConfigInput!) { setAiConfig(values: $values) { baseUrl } }`;

describe('aiModels', () => {
  it('lists what the endpoint serves, sorted, once each', async () => {
    const { aiModels } = await board.person.expectOk(MODELS, { baseUrl: `${baseUrl}/` });
    expect(aiModels).toEqual([
      { id: 'alpha', contextLength: 8192 },
      { id: 'zeta', contextLength: null },
    ]);
    expect(lastAuth).toBeUndefined();
  });

  it("says which models are remote agents, with their cards' name and description", async () => {
    const CARDS = `query ($baseUrl: String!) {
      aiModels(baseUrl: $baseUrl) { id contextLength name description remoteAgent }
    }`;
    const { aiModels } = await board.person.expectOk(CARDS, { baseUrl: baseUrl.replace('/v1', '/router/v1') });
    expect(aiModels).toEqual([
      { id: 'qwen3', contextLength: 8192, name: null, description: null, remoteAgent: false },
      { id: 'triage', contextLength: 32768, name: 'Triage', description: 'Sorts new issues', remoteAgent: true },
    ]);
  });

  it("asks with the AI config's stored key only at the config's endpoint", async () => {
    // The board's config points elsewhere, so its key stays home.
    await board.person.expectOk(MODELS, { baseUrl });
    expect(lastAuth).toBeUndefined();
    await board.person.expectOk(SET, { values: { baseUrl } });
    await board.person.expectOk(MODELS, { baseUrl });
    expect(lastAuth).toBe('Bearer sk-secret');
  });

  it('asks with a key typed but not yet saved, over the stored one', async () => {
    await board.person.expectOk(SET, { values: { baseUrl } });
    await board.person.expectOk(MODELS, { baseUrl, apiKey: ' sk-typed ' });
    expect(lastAuth).toBe('Bearer sk-typed');
  });

  it('says why when the endpoint will not list them', async () => {
    const missing = await board.person.expectError(MODELS, { baseUrl: `${baseUrl}/nothing` });
    expect(missing).toMatchObject({ code: 'BAD_USER_INPUT' });
    expect(missing.message).toMatch(/no model listing there \(404\)/);
    const odd = await board.person.expectError(MODELS, { baseUrl: 'file:///etc' });
    expect(odd.message).toMatch(/http:\/\/ or https:\/\//);
  });

  it("will not use another person's key, or answer an API key", async () => {
    await board.person.expectOk(SET, { values: { baseUrl } });
    const other = await createBoard(db, 'other@example.com');
    await other.person.expectOk(MODELS, { baseUrl });
    expect(lastAuth).toBeUndefined();
    const key = createClient(db, board.userId, {
      ai: true,
      actor: { kind: 'apiKey', userId: board.userId, keyId: '00000000-0000-0000-0000-000000000000' },
    });
    expect((await key.expectError(MODELS, { baseUrl })).code).toBe('FORBIDDEN');
  });
});

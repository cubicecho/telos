import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { progressChunk, type RunEvent } from '@cubicecho/agent-core';
import {
  createMcpHttpHandler,
  createMcpServer,
  inputRequired,
  isSpecType,
  type McpServerFactory,
  ProtocolEra,
  type Tool,
} from '@cubicecho/mcp-host';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import * as dbSchema from '@telos/db/schema';
import { eq } from 'drizzle-orm';
import express from 'express';
import { graphql } from 'graphql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Board, createBoard, SET_AI_MODE, setLane } from '../../../server/src/__tests__/board.ts';
import { authFor, createTestDb, schemaFor, type TestDb } from '../../../server/src/__tests__/helpers.ts';
import { createRateLimiter } from '../../../server/src/auth/rate-limit.ts';
import { createContextFactory } from '../../../server/src/graphql/context-factory.ts';
// The runner never imports the server or the database; its test does, to stand
// a real telos up for it to talk to.
import { toHeaders } from '../../../server/src/http/headers.ts';
import { setInstanceRunLimit } from '../../../server/src/instance/settings.ts';
import { mountMcp } from '../../../server/src/mcp/endpoint.ts';
import { startRunner } from '../embed.ts';
import { hookStatus } from '../execute.ts';
import { type LoopOptions, tick } from '../loop.ts';
import { takeTests } from '../probes.ts';
import { takeSessionDeletes } from '../session-deletes.ts';
import { createTelos } from '../telos.ts';

// The runner end to end: a real telos over HTTP (GraphQL for the runner, /mcp
// for the agent), and a scripted OpenAI-compatible endpoint standing in for the
// model. What is pinned is the whole path a todo takes through a station.

const RUNNER_KEY = 'runner-secret';

/** One scripted reply: words, or a tool call, which may come with the model's thinking. */
type Reply =
  | { content: string; progress?: RunEvent[] }
  | { tool: string; args: Record<string, unknown>; thinking?: string }
  | { fail: number };

let db: TestDb;
let board: Board;
const servers: Server[] = [];
const closers: Array<() => Promise<void>> = [];
let telosUrl: string;
let llm: {
  url: string;
  script: (
    messages: Array<{ role: string; content: unknown; reasoning_content?: string }>,
    tools: Array<{ function: { name: string } }>,
    body: Record<string, unknown>,
  ) => Reply | Promise<Reply>;
};

beforeEach(async () => {
  db = await createTestDb();
  board = await createBoard(db, 'owner@example.com');
  telosUrl = await serveTelos();
  llm = { url: await serveLlm(), script: () => ({ content: 'Done.' }) };
  await db.update(dbSchema.agents).set({ baseUrl: llm.url }).where(eq(dbSchema.agents.id, board.agentId));
});

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

/** A server as these tests describe one: `id` is its slug. */
interface TestServer {
  id: string;
  name: string;
  url: string;
  hiddenTools?: string[];
  hooks?: unknown[];
}

/**
 * Makes these the account's MCP servers. The board's agent names none in
 * particular, so it reaches them all.
 *
 * @param rows The servers.
 */
async function setServers(rows: TestServer[]): Promise<void> {
  await db.delete(dbSchema.mcpServers).where(eq(dbSchema.mcpServers.userId, board.userId));
  await db.insert(dbSchema.mcpServers).values(
    rows.map(({ id, name, url, hiddenTools, hooks }) => ({
      userId: board.userId,
      slug: id,
      name,
      url,
      hiddenTools: hiddenTools ?? [],
      hooks: hooks ?? [],
    })),
  );
}

/**
 * Listens on an ephemeral port.
 *
 * @param handler The request handler.
 * @returns The origin.
 */
async function listen(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/**
 * Telos with AI on: /graphql and /mcp over the test database.
 *
 * @returns Its origin.
 */
async function serveTelos(): Promise<string> {
  const app = express();
  const { schema } = schemaFor(db, true);
  const contextFor = createContextFactory(db, authFor(db), createRateLimiter(), { ai: true, runnerKey: RUNNER_KEY });
  app.post('/graphql', express.json(), async (req, res) => {
    const result = await graphql({
      schema,
      source: req.body.query,
      variableValues: req.body.variables,
      contextValue: await contextFor(toHeaders(req.headers)),
    });
    res.json(result);
  });
  const mcp = mountMcp(app, { ai: true, db, schema, contextFor, version: '0' });
  if (mcp) closers.push(() => mcp.close());
  return listen(app);
}

/**
 * A chat-completions endpoint that answers whatever `llm.script` says:
 * streamed, as a run asks, or whole, for a call that does not stream.
 *
 * @returns Its base URL.
 */
async function serveLlm(): Promise<string> {
  let calls = 0;
  const origin = await listen((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', async () => {
      if (!req.url?.endsWith('/chat/completions')) {
        res.writeHead(404).end();
        return;
      }
      const request = JSON.parse(body);
      const reply = await llm.script(request.messages, request.tools ?? [], request);
      if ('fail' in reply) {
        res.writeHead(reply.fail, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'The model is on fire.' } }));
        return;
      }
      calls++;
      if (!JSON.parse(body).stream && 'content' in reply) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: `c${calls}`,
            object: 'chat.completion',
            created: 0,
            model: 'tiny',
            choices: [{ index: 0, message: { role: 'assistant', content: reply.content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          }),
        );
        return;
      }
      const chunk = (delta: unknown, finish: string | null) =>
        `data: ${JSON.stringify({
          id: `c${calls}`,
          object: 'chat.completion.chunk',
          created: 0,
          model: 'tiny',
          choices: [{ index: 0, delta, finish_reason: finish }],
        })}\n\n`;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if ('tool' in reply) {
        if (reply.thinking) res.write(chunk({ role: 'assistant', reasoning_content: reply.thinking }, null));
        res.write(
          chunk(
            {
              role: 'assistant',
              tool_calls: [
                {
                  index: 0,
                  id: `call_${calls}`,
                  type: 'function',
                  function: { name: reply.tool, arguments: JSON.stringify(reply.args) },
                },
              ],
            },
            null,
          ),
        );
        res.write(chunk({}, 'tool_calls'));
      } else {
        // A remote agent's own loop says what it did as progress chunks.
        for (const event of reply.progress ?? []) {
          res.write(
            `data: ${JSON.stringify(progressChunk(event, { id: `c${calls}`, created: 0, model: 'tiny' }))}\n\n`,
          );
        }
        res.write(chunk({ role: 'assistant', content: reply.content }, null));
        res.write(chunk({}, 'stop'));
      }
      res.write(
        `data: ${JSON.stringify({
          id: `c${calls}`,
          object: 'chat.completion.chunk',
          created: 0,
          model: 'tiny',
          choices: [],
          usage: {
            prompt_tokens: 10,
            completion_tokens: 5,
            total_tokens: 15,
            prompt_tokens_details: { cached_tokens: 4 },
          },
        })}\n\n`,
      );
      res.end('data: [DONE]\n\n');
    });
  });
  return `${origin}/v1`;
}

/** Both protocol eras, for the tests of what a run does with an agent's own servers. */
const ERAS = [ProtocolEra.Modern, ProtocolEra.Legacy] as const;

/**
 * Serves an MCP server on /mcp in one protocol era. Modern is mcp-host's door,
 * which answers both eras, so the runner's pool settles on modern. Legacy is a
 * 2025-only server keeping a session per client, as a 2025 server does: the
 * pool's probe for modern is refused, and it falls back to the 2025 handshake.
 *
 * @param factory Builds the server.
 * @param era The era it speaks.
 * @returns Its URL.
 */
async function serveMcp(factory: McpServerFactory, era: ProtocolEra): Promise<string> {
  const app = express();
  if (era === ProtocolEra.Modern) {
    const door = createMcpHttpHandler(factory);
    closers.push(() => door.close());
    app.all('/mcp', express.json(), door);
    return `${await listen(app)}/mcp`;
  }
  const sessions = new Map<string, NodeStreamableHTTPServerTransport>();
  app.all('/mcp', express.json(), async (req, res) => {
    const id = req.headers['mcp-session-id'];
    let transport = typeof id === 'string' ? sessions.get(id) : undefined;
    if (transport === undefined) {
      const opened: NodeStreamableHTTPServerTransport = new NodeStreamableHTTPServerTransport({
        sessionIdGenerator: randomUUID,
        onsessioninitialized: (sessionId) => {
          sessions.set(sessionId, opened);
        },
      });
      const server = await factory({ era: ProtocolEra.Legacy });
      closers.push(() => server.close());
      await server.connect(opened);
      transport = opened;
    }
    await transport.handleRequest(req, res, req.body);
  });
  return `${await listen(app)}/mcp`;
}

/** What the agent's own server lists. */
const DESK_TOOLS: Tool[] = [
  {
    name: 'write_file',
    description: 'Writes a file.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    },
  },
  { name: 'recall', description: 'What you remember.', inputSchema: { type: 'object', properties: {} } },
];

/**
 * An agent's own MCP server: a file tool to write with, and a memory tool its
 * hook calls before every turn.
 *
 * @param recalled What the memory tool answers.
 * @param era The protocol era it speaks.
 * @returns Its URL, the files written through it, and what the memory tool was called with.
 */
async function serveTools(
  recalled: string,
  era: ProtocolEra = ProtocolEra.Modern,
): Promise<{ url: string; written: Map<string, string>; recalls: Array<Record<string, unknown>> }> {
  const written = new Map<string, string>();
  const recalls: Array<Record<string, unknown>> = [];
  const factory = createMcpServer({
    name: 'desk',
    version: '0',
    capabilities: { tools: {} },
    register: (server) => {
      server.server.setRequestHandler('tools/list', () => ({ tools: DESK_TOOLS }));
      server.server.setRequestHandler('tools/call', (request) => {
        if (request.params.name === 'write_file') {
          const args = request.params.arguments as { path: string; content: string };
          written.set(args.path, args.content);
          return { content: [{ type: 'text', text: 'Written.' }] };
        }
        recalls.push(request.params.arguments ?? {});
        return { content: [{ type: 'text', text: recalled }] };
      });
    },
  });
  return { url: await serveMcp(factory, era), written, recalls };
}

/** The key the asking server's question is answered under. */
const ENVIRONMENT = 'environment';

/**
 * A server whose one tool asks a person before it does anything: MCP's
 * elicitation, as an input request. A modern client answers it and calls
 * again; for a 2025 client the SDK asks over the session instead, which is why
 * the legacy era is a server that keeps one.
 *
 * @param era The protocol era it speaks.
 * @returns Its URL, and how each question it asked was answered.
 */
async function serveAsking(era: ProtocolEra): Promise<{ url: string; answers: string[] }> {
  const answers: string[] = [];
  const factory = createMcpServer({
    name: 'deploys',
    version: '0',
    capabilities: { tools: {} },
    register: (server) => {
      server.server.setRequestHandler('tools/list', () => ({
        tools: [
          {
            name: 'release',
            description: 'Releases it.',
            inputSchema: { type: 'object', properties: {} },
          },
        ],
      }));
      server.server.setRequestHandler('tools/call', (_request, ctx) => {
        const answer = ctx.mcpReq.inputResponses?.[ENVIRONMENT];
        const isAnswered = isSpecType.ElicitResult(answer);
        if (isAnswered === false) {
          return inputRequired({
            inputRequests: {
              [ENVIRONMENT]: inputRequired.elicit({
                message: 'Which environment?',
                requestedSchema: {
                  type: 'object',
                  properties: {
                    environment: { type: 'string', enum: ['staging', 'production'] },
                    token: { type: 'string', title: 'Deploy token' },
                  },
                  required: ['environment'],
                },
              }),
            },
          });
        }
        answers.push(answer.action);
        return answer.action === 'accept'
          ? { content: [{ type: 'text', text: 'Released.' }] }
          : { content: [{ type: 'text', text: 'Nobody said where to.' }], isError: true };
      });
    },
  });
  return { url: await serveMcp(factory, era), answers };
}

/**
 * The runner's loop options against the test telos.
 *
 * @param overrides Anything to change.
 * @returns The options.
 */
function loopOptions(overrides: Partial<LoopOptions> = {}): LoopOptions {
  return {
    telos: createTelos({ telosUrl, runnerKey: RUNNER_KEY }),
    telosUrl,
    pollMs: 10,
    heartbeatMs: 50,
    log: () => {},
    ...overrides,
  };
}

/**
 * One pass of the loop, waited out to the end of every run it started.
 *
 * @param options The loop's options.
 * @returns How many runs it started.
 */
async function cycle(options = loopOptions()): Promise<number> {
  const running = new Map<string, Promise<unknown>>();
  const started = await tick(options, running);
  await Promise.all(running.values());
  return started;
}

async function todoRow(id: string) {
  const [row] = await db.select().from(dbSchema.todos).where(eq(dbSchema.todos.id, id));
  return row;
}

async function runsOf(todoId: string) {
  return db.select().from(dbSchema.runs).where(eq(dbSchema.runs.todoId, todoId));
}

describe('the runner', () => {
  it('works a todo through its station, using telos through the run token', async () => {
    const todoId = await board.addTodo('Write it');
    const seen: string[] = [];
    const offered: string[] = [];
    let step = 0;
    llm.script = (messages, tools) => {
      seen.push(...messages.map((message) => String(message.content ?? '')));
      offered.push(...tools.map((tool) => tool.function.name));
      step++;
      return step === 1
        ? { tool: 'telos__add_todo_note', args: { todoId, body: '## Halfway there.\nMore to come.' } }
        : { content: 'Wrote it.' };
    };

    expect(await cycle()).toBe(1);

    expect(seen[0]).toContain('Project: P');
    expect(seen[0]).toContain('call ask_person');
    expect(seen[1]).toContain('Todo: Write it');
    const todo = await todoRow(todoId);
    expect(todo.laneId).toBe(board.lanes[2].id);
    expect(todo.completedAt).not.toBeNull();
    const [run] = await runsOf(todoId);
    expect(run).toMatchObject({ status: 'ok', output: 'Wrote it.', toolCalls: 1, totalTokens: 30 });
    const thread = await db.select().from(dbSchema.todoNotes).where(eq(dbSchema.todoNotes.todoId, todoId));
    expect(
      thread.map((note: typeof dbSchema.todoNotes.$inferSelect) => [note.kind, note.body, note.actorKind, note.runId]),
    ).toEqual([
      ['note', '## Halfway there.\nMore to come.', 'agent', run.id],
      ['report', 'Wrote it.', 'agent', run.id],
    ]);
    expect(offered).toContain('telos__add_todo_note');
    // A run says what it made through the door's record_artifact, the one way
    // to name something made where telos cannot see.
    expect(offered).toContain('telos__record_artifact');
    // The note it left is kept as a link to it.
    const made = await db.select().from(dbSchema.artifacts).where(eq(dbSchema.artifacts.todoId, todoId));
    expect(made).toEqual([
      expect.objectContaining({
        location: `telos:note/${thread[0].id}`,
        source: 'detected',
        serverSlug: 'telos',
        tool: 'add_todo_note',
        title: 'Halfway there.',
        mediaType: 'text/markdown',
      }),
    ]);
  });

  it('stops to ask a person, and works the todo again once they answer', async () => {
    const todoId = await board.addTodo('Store the settings');
    const offered: string[] = [];
    const told: string[] = [];
    let calls = 0;
    llm.script = (messages, tools) => {
      calls++;
      offered.push(...tools.map((tool) => tool.function.name));
      told.push(messages.map((message) => String(message.content ?? '')).join('\n'));
      if (calls === 1) return { tool: 'ask_person', args: { question: 'Postgres or SQLite?' } };
      return { content: 'Stored them in Postgres.' };
    };

    expect(await cycle()).toBe(1);

    // The call ends the run: the model is not asked again.
    expect(calls).toBe(1);
    expect(offered).toContain('ask_person');
    expect(told[0]).toContain('ask_person');
    const [run] = await runsOf(todoId);
    expect(run).toMatchObject({ status: 'asked', output: 'Postgres or SQLite?', error: null });
    expect((await todoRow(todoId)).laneId).toBe(board.lanes[0].id);

    // Nothing runs it while the question is open.
    expect(await cycle()).toBe(0);

    await board.person.expectOk(`mutation ($todoId: ID!) { answerTodo(todoId: $todoId, text: "Postgres.") { id } }`, {
      todoId,
    });
    expect(await cycle()).toBe(1);
    expect(told.at(-1)).toContain('An agent asked: Postgres or SQLite?');
    expect(told.at(-1)).toContain('Postgres.');
    expect((await todoRow(todoId)).laneId).toBe(board.lanes[2].id);
  });

  it.each(
    ERAS,
  )('stops to ask a person when a server asks for input mid-call, and tells the server nobody is there, %s era', async (era) => {
    const deploys = await serveAsking(era);
    await setServers([{ id: 'deploys', name: 'Deploys', url: deploys.url }]);
    const todoId = await board.addTodo('Release it');
    const told: string[] = [];
    let calls = 0;
    llm.script = (messages) => {
      calls++;
      told.push(messages.map((message) => String(message.content ?? '')).join('\n'));
      if (calls === 1) return { tool: 'deploys__release', args: {} };
      return { content: 'Released to staging.' };
    };

    expect(await cycle()).toBe(1);

    // The server heard a cancel, and the model is not asked again.
    expect(deploys.answers).toEqual(['cancel']);
    expect(calls).toBe(1);
    const [run] = await runsOf(todoId);
    expect(run).toMatchObject({ status: 'asked', error: null });
    expect(run.output).toContain('The MCP server "Deploys" asked for input during `deploys__release`');
    expect(run.output).toContain('Deploys asks: Which environment?');
    expect(run.output).toContain('- `environment`, one of: staging, production, required');
    expect(run.output).toMatch(/Deploy token \(`token`\), text — this looks like a secret/);
    expect(run.events).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'notice', name: 'Deploys' })]));
    expect((await todoRow(todoId)).laneId).toBe(board.lanes[0].id);

    // It waits for the person, as any question does.
    expect(await cycle()).toBe(0);
    await board.person.expectOk(`mutation ($todoId: ID!) { answerTodo(todoId: $todoId, text: "Staging.") { id } }`, {
      todoId,
    });
    expect(await cycle()).toBe(1);
    expect(told.at(-1)).toContain('An agent asked: The MCP server "Deploys" asked for input');
    expect(told.at(-1)).toContain('pass the reply to the tool in its arguments');
    expect(told.at(-1)).toContain('Staging.');
  });

  it('tells hooks a run that asked was stopped, since they know no other word for it', () => {
    expect(hookStatus('asked')).toBe('stopped');
    expect(hookStatus('ok')).toBe('ok');
  });

  it('keeps a file no tool in the run wrote as its agent’s word for it', async () => {
    const desk = await serveTools('');
    await setServers([{ id: 'desk', name: 'Desk', url: desk.url }]);
    const todoId = await board.addTodo('Summarise it');
    let step = 0;
    let system = '';
    llm.script = (messages, tools) => {
      step++;
      if (step === 1) {
        system = String(messages[0]?.content ?? '');
        const names = tools.map((tool) => tool.function.name);
        expect(names).toContain('telos__record_artifact');
        // The loop never offers one of its own.
        expect(names).not.toContain('record_artifact');
        return {
          tool: 'telos__record_artifact',
          args: { todoId, location: 'fs:///summary.md', label: 'Summary' },
        };
      }
      return { content: 'Here is the summary.' };
    };

    await cycle();

    // The loop points the model at the door's tool.
    expect(system).toContain('telos__record_artifact');
    const [run] = await runsOf(todoId);
    const made = await db.select().from(dbSchema.artifacts).where(eq(dbSchema.artifacts.todoId, todoId));
    expect(made).toEqual([
      expect.objectContaining({ location: 'fs:///summary.md', source: 'declared', title: 'Summary', runId: run.id }),
    ]);
  });

  it.each(ERAS)('runs the agent’s hooks, keeps what it made, and shows its work as it goes, %s era', async (era) => {
    const desk = await serveTools('The owner likes their plans short.', era);
    await setServers([
      {
        id: 'desk',
        name: 'Desk',
        url: desk.url,
        hiddenTools: ['recall'],
        hooks: [{ id: 'memory', on: 'beforeExchange', tool: 'recall', inject: true }],
      },
    ]);
    const todoId = await board.addTodo('Plan it');
    const asked: string[] = [];
    let step = 0;
    llm.script = async (messages) => {
      asked.push(messages.map((message) => String(message.content ?? '')).join('\n'));
      step++;
      if (step === 1) return { tool: 'desk__write_file', args: { path: '/work/plan.md', content: '# Plan' } };
      if (step === 2) {
        // Slow enough for a heartbeat to carry the write to telos mid-run.
        await new Promise((resolve) => setTimeout(resolve, 200));
        const [live] = await runsOf(todoId);
        expect(live.status).toBe('running');
        expect(live.events.map((event: dbSchema.RunEvent) => event.kind)).toContain('tool_call');
        return {
          tool: 'telos__record_artifact',
          args: { todoId, location: '/work/plan.md', label: 'The plan' },
        };
      }
      return { content: 'Planned.' };
    };

    await cycle();

    expect(desk.written.get('/work/plan.md')).toBe('# Plan');
    expect(asked[0]).toContain('The owner likes their plans short.');
    const [run] = await runsOf(todoId);
    expect(run.status).toBe('ok');
    const kinds = run.events.map((event: dbSchema.RunEvent) => event.kind);
    expect(kinds).toEqual(expect.arrayContaining(['hook', 'tool_call', 'tool_result']));
    expect(run.events.find((event: dbSchema.RunEvent) => event.kind === 'hook')?.text).toContain('likes their plans');
    // What the model said is in the log as it said it, one block, and what it was told is kept.
    expect(
      run.events.filter((event: dbSchema.RunEvent) => event.kind === 'output').map((e: dbSchema.RunEvent) => e.text),
    ).toEqual(['Planned.']);
    expect(kinds).toContain('turn');
    expect(run.userPrompt).toContain('Plan it');
    expect(run.systemPrompt).toBeTruthy();
    expect(run.model).toBeTruthy();
    const made = await db.select().from(dbSchema.artifacts).where(eq(dbSchema.artifacts.todoId, todoId));
    expect(made).toEqual([
      // Seen written, and named by the agent: one row, the write's, with the agent's title.
      expect.objectContaining({
        location: '/work/plan.md',
        source: 'detected',
        action: 'created',
        serverSlug: 'desk',
        tool: 'write_file',
        title: 'The plan',
        mediaType: 'text/markdown',
        sizeBytes: 6,
        runId: run.id,
      }),
    ]);
  });

  it('opens the session on a todo’s first run, and not on the ones after', async () => {
    const desk = await serveTools('What is known so far.');
    await setServers([
      {
        id: 'desk',
        name: 'Desk',
        url: desk.url,
        hiddenTools: ['recall'],
        hooks: [
          { id: 'opening', on: 'sessionStart', tool: 'recall', inject: true },
          { id: 'memory', on: 'beforeExchange', tool: 'recall', inject: true },
        ],
      },
    ]);
    const todoId = await board.addTodo('Plan it');
    const hooksOf = (run: typeof dbSchema.runs.$inferSelect) =>
      run.events
        .filter((event: dbSchema.RunEvent) => event.kind === 'hook')
        .map((event: dbSchema.RunEvent) => event.text?.split(' · ')[0]);

    llm.script = () => ({ fail: 400 });
    await cycle();
    llm.script = () => ({ content: 'Planned.' });
    await cycle();

    const [first, second] = (await runsOf(todoId)).sort(
      (a: typeof dbSchema.runs.$inferSelect, b: typeof dbSchema.runs.$inferSelect) =>
        a.startedAt.getTime() - b.startedAt.getTime(),
    );
    expect(hooksOf(first)).toEqual(expect.arrayContaining(['sessionStart', 'beforeExchange']));
    expect(second.status).toBe('ok');
    expect(hooksOf(second)).toContain('beforeExchange');
    expect(hooksOf(second)).not.toContain('sessionStart');
  });

  it('turns a todos block into child todos, and keeps it out of the report', async () => {
    const parentId = await board.addTodo('Build the thing');
    llm.script = () => ({
      content: `Here you go:\n\n\`\`\`todos\n${JSON.stringify([
        { title: 'Design it', body: 'Sketch first.', acceptance: 'A sketch.' },
        { title: 'Make it', dependsOn: ['Design it'] },
      ])}\n\`\`\``,
    });

    await cycle();

    const children = await db.select().from(dbSchema.todos).where(eq(dbSchema.todos.parentId, parentId));
    expect(children.map((child: typeof dbSchema.todos.$inferSelect) => [child.title, child.notes])).toEqual([
      ['Design it', 'Sketch first.'],
      ['Make it', null],
    ]);
    const [run] = await runsOf(parentId);
    expect(run.output).toBe('Here you go:');
  });

  it('reports a model that fails as a failed run, and leaves the todo', async () => {
    const todoId = await board.addTodo('Write it');
    llm.script = () => ({ fail: 400 });

    await cycle();

    const [run] = await runsOf(todoId);
    expect(run.status).toBe('error');
    expect(run.error).toBeTruthy();
    expect((await todoRow(todoId)).laneId).toBe(board.lanes[0].id);
  });

  it('keeps what a failed run wrote before its model failed', async () => {
    const desk = await serveTools('');
    await setServers([{ id: 'desk', name: 'Desk', url: desk.url }]);
    const todoId = await board.addTodo('Draft it');
    let step = 0;
    llm.script = () => {
      step++;
      return step === 1 ? { tool: 'desk__write_file', args: { path: 'draft.md', content: 'Half' } } : { fail: 400 };
    };

    await cycle();

    const [run] = await runsOf(todoId);
    expect(run.status).toBe('error');
    const made = await db.select().from(dbSchema.artifacts).where(eq(dbSchema.artifacts.todoId, todoId));
    expect(made).toEqual([
      expect.objectContaining({
        location: 'draft.md',
        source: 'detected',
        action: 'created',
        serverSlug: 'desk',
        tool: 'write_file',
        sizeBytes: 4,
      }),
    ]);
  });

  it('stops when telos says stop, and the stopped run writes nothing', async () => {
    const todoId = await board.addTodo('Write it');
    let release: () => void = () => {};
    let heldToTheEnd = false;
    llm.script = async () => {
      // Hold the model's answer until the person has cancelled. The timer is
      // only there so a runner that never stops cannot hang the suite.
      const [run] = await runsOf(todoId);
      await board.person.expectOk(`mutation ($id: ID!) { cancelRun(id: $id) { id } }`, { id: run.id });
      await new Promise<void>((resolve) => {
        release = resolve;
        setTimeout(() => {
          heldToTheEnd = true;
          resolve();
        }, 2000);
      });
      return { content: 'Wrote it anyway.' };
    };

    await cycle();
    release();

    // The cycle ended on the stop, not on the model's answer. Asked of the
    // timer rather than the clock, so a busy machine cannot fail it.
    expect(heldToTheEnd).toBe(false);
    const [run] = await runsOf(todoId);
    expect(run.status).toBe('stopped');
    expect((await todoRow(todoId)).laneId).toBe(board.lanes[0].id);
    const thread = await db.select().from(dbSchema.todoNotes).where(eq(dbSchema.todoNotes.todoId, todoId));
    expect(thread).toEqual([]);
  });

  it("keeps to the instance's run limit, whatever a lane's WIP limit says", async () => {
    await setLane(board.person, board.lanes[0].id, { wipLimit: 5 });
    for (const title of ['One', 'Two', 'Three', 'Four']) await board.addTodo(title);
    await setInstanceRunLimit(db, 1);
    expect(await cycle()).toBe(1);
    // Read afresh on every ask, so raising it takes on the next one.
    await setInstanceRunLimit(db, 2);
    expect(await cycle()).toBe(2);
    expect(await cycle()).toBe(1);
  });

  it('leaves a board that does not run by itself alone, but for the todo a person asks for', async () => {
    await board.person.expectOk(SET_AI_MODE, { id: board.projectId, mode: 'LANE' });
    await setLane(board.person, board.lanes[0].id, { wipLimit: 5 });
    const asked = await board.addTodo('Asked');
    const other = await board.addTodo('Other');
    expect(await cycle()).toBe(0);

    await board.person.expectOk(`mutation ($id: ID!) { runTodo(id: $id) { id } }`, { id: asked });
    expect(await cycle()).toBe(1);
    expect(await cycle()).toBe(0);

    const [run] = await runsOf(asked);
    expect(run).toMatchObject({ status: 'ok', output: 'Done.' });
    expect((await todoRow(asked)).completedAt).not.toBeNull();
    expect(await runsOf(other)).toEqual([]);
    expect((await todoRow(other)).laneId).toBe(board.lanes[0].id);
  });

  it('is refused by telos without the right key', async () => {
    await board.addTodo('Write it');
    await expect(cycle(loopOptions({ telos: createTelos({ telosUrl, runnerKey: 'wrong' }) }))).rejects.toThrow();
  });
});

describe('the prefix a prompt cache keeps', () => {
  /** What the first request of each run declared: its system prompt, and its tools whole. */
  async function firstRequests(titles: string[]): Promise<Array<{ system: string; tools: string }>> {
    const seen: Array<{ system: string; tools: string }> = [];
    llm.script = (messages, tools) => {
      if (messages.length === 2) seen.push({ system: String(messages[0].content), tools: JSON.stringify(tools) });
      return { content: 'Done.' };
    };
    for (const title of titles) {
      await board.addTodo(title);
      await cycle();
    }
    return seen;
  }

  for (const toolDiscovery of [false, true]) {
    it(`is the same for two todos in one lane, byte for byte (${toolDiscovery ? 'on demand' : 'eager'})`, async () => {
      const desk = await serveTools('');
      await setServers([{ id: 'desk', name: 'Desk', url: desk.url }]);
      await db.update(dbSchema.agents).set({ toolDiscovery }).where(eq(dbSchema.agents.id, board.agentId));

      const [first, second] = await firstRequests(['Add a search box', 'Fix the export, which drops rows']);

      expect(first.system).toContain('Project: P');
      expect(first.system).not.toContain('search box');
      expect(second.system).toBe(first.system);
      expect(second.tools).toBe(first.tools);
      expect(JSON.parse(first.tools).length).toBeGreaterThan(0);
    });
  }

  it('adds a tool loaded on demand at the end, in the order it was loaded', async () => {
    const desk = await serveTools('');
    await setServers([{ id: 'desk', name: 'Desk', url: desk.url }]);
    await db.update(dbSchema.agents).set({ toolDiscovery: true }).where(eq(dbSchema.agents.id, board.agentId));
    const declared: string[][] = [];
    llm.script = (_messages, tools) => {
      declared.push(tools.map((tool) => tool.function.name));
      if (declared.length === 1) return { tool: 'load_tools', args: { names: ['desk__write_file'] } };
      if (declared.length === 2) return { tool: 'load_tools', args: { names: ['desk__recall'] } };
      return { content: 'Done.' };
    };
    await board.addTodo('Write it');

    await cycle();

    const [start, afterOne, afterTwo] = declared;
    expect(afterOne).toEqual([...start, 'desk__write_file']);
    expect(afterTwo).toEqual([...afterOne, 'desk__recall']);
  });

  it('records how much of each prompt the endpoint served from its cache', async () => {
    const todoId = await board.addTodo('Write it');
    llm.script = () => ({ content: 'Done.' });

    await cycle();

    const [run] = await runsOf(todoId);
    expect(run).toMatchObject({ promptTokens: 10, cachedInputTokens: 4 });
  });
});

describe('the thinking a model is sent back', () => {
  /** The assistant message a run's second request replays, after a tool call the model thought about. */
  async function replayed(): Promise<{ role: string; reasoning_content?: string } | undefined> {
    const desk = await serveTools('Nothing yet.');
    await setServers([{ id: 'desk', name: 'Desk', url: desk.url }]);
    const requests: Array<Array<{ role: string; reasoning_content?: string }>> = [];
    llm.script = (messages) => {
      requests.push(messages);
      if (requests.length === 1) return { tool: 'desk__recall', args: {}, thinking: 'Check memory first.' };
      return { content: 'Done.' };
    };
    await board.addTodo('Remember it');
    await cycle();
    return requests[1]?.find((message) => message.role === 'assistant');
  }

  it('goes back on the tool call when nothing says otherwise', async () => {
    expect((await replayed())?.reasoning_content).toBe('Check memory first.');
  });

  it('stays out of the request when the agent says never', async () => {
    await db.update(dbSchema.agents).set({ reasoningReplay: 'none' }).where(eq(dbSchema.agents.id, board.agentId));
    const message = await replayed();
    expect(message).toBeDefined();
    expect(message).not.toHaveProperty('reasoning_content');
  });
});

describe('a remote agent', () => {
  it('is sent none of the sampling it runs itself, and every tool up front, with nothing picked first', async () => {
    const desk = await serveTools('');
    await setServers([{ id: 'desk', name: 'Desk', url: desk.url }]);
    await db
      .update(dbSchema.agents)
      .set({
        remoteAgent: true,
        temperature: 0.2,
        maxTokens: 512,
        reasoningEffort: 'high',
        toolDiscovery: true,
        toolSelectModel: 'tiny',
      })
      .where(eq(dbSchema.agents.id, board.agentId));
    const bodies: Array<Record<string, unknown>> = [];
    llm.script = (_messages, _tools, body) => {
      bodies.push(body);
      return { content: 'Done.' };
    };
    const todoId = await board.addTodo('Sort it');

    await cycle();

    // One request: no tool-picking call went ahead of it.
    expect(bodies).toHaveLength(1);
    const [body] = bodies;
    for (const field of ['temperature', 'max_tokens', 'max_completion_tokens', 'reasoning_effort']) {
      expect(body).not.toHaveProperty(field);
    }
    expect(body.agent_core).toMatchObject({ progress: true });
    const names = (body.tools as Array<{ function: { name: string } }>).map((tool) => tool.function.name);
    expect(names).toContain('desk__write_file');
    expect(names).not.toContain('load_tools');
    // The door's record_artifact is handed back like any of telos's tools, and
    // the remote loop is told it is where the model names what it made.
    expect(names).toContain('telos__record_artifact');
    expect(names).not.toContain('record_artifact');
    expect(body.agent_core).toMatchObject({ artifactTool: 'telos__record_artifact' });
    const [run] = await runsOf(todoId);
    expect(run.status).toBe('ok');
  });

  it('keeps what the remote agent’s own loop says it made', async () => {
    await db.update(dbSchema.agents).set({ remoteAgent: true }).where(eq(dbSchema.agents.id, board.agentId));
    const made = (seq: number, source?: 'detected'): RunEvent => ({
      kind: 'artifact',
      runId: 'remote-run',
      seq,
      at: 0,
      exchange: '',
      ok: null,
      usage: null,
      id: `remote_call_${seq}`,
      name: 'Write',
      text: `/work/report-${seq}.md`,
      link: { uri: `/work/report-${seq}.md`, name: `report-${seq}.md` },
      ...(source ? { source, action: 'created' } : {}),
    });
    llm.script = () => ({ content: 'Done.', progress: [made(1, 'detected'), made(2)] });
    const todoId = await board.addTodo('Report on it');

    await cycle();

    const [run] = await runsOf(todoId);
    expect(run.status).toBe('ok');
    const rows = await db.select().from(dbSchema.artifacts).where(eq(dbSchema.artifacts.todoId, todoId));
    expect(rows.map((row: typeof dbSchema.artifacts.$inferSelect) => [row.location, row.source, row.runId])).toEqual(
      expect.arrayContaining([
        ['/work/report-1.md', 'detected', run.id],
        ['/work/report-2.md', 'detected', run.id],
      ]),
    );
  });

  /** What a run's first request to the model says, for a todo added now. */
  async function firstRequest(): Promise<Record<string, unknown>> {
    const bodies: Array<Record<string, unknown>> = [];
    llm.script = (_messages, _tools, body) => {
      bodies.push(body);
      return { content: 'Done.' };
    };
    await board.addTodo('Sort it');
    await cycle();
    return bodies[0];
  }

  /** Makes the account's default model a remote agent, at the scripted endpoint. */
  async function remoteDefault(): Promise<void> {
    const remote = { baseUrl: llm.url, model: 'triage', remoteAgent: true, temperature: 0.2, maxTokens: 512 };
    await db
      .insert(dbSchema.agentDefaults)
      .values({ userId: board.userId, ...remote })
      .onConflictDoUpdate({ target: dbSchema.agentDefaults.userId, set: remote });
  }

  it('is what an agent runs that inherits a remote default', async () => {
    await remoteDefault();
    await db
      .update(dbSchema.agents)
      .set({ baseUrl: null, model: null, remoteAgent: null })
      .where(eq(dbSchema.agents.id, board.agentId));

    const body = await firstRequest();

    expect(body.model).toBe('triage');
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('max_tokens');
    expect(body.agent_core).toMatchObject({ progress: true });
  });

  it('is not what an agent runs that picked a model of its own over a remote default', async () => {
    await remoteDefault();
    await db
      .update(dbSchema.agents)
      .set({ model: 'tiny', remoteAgent: false })
      .where(eq(dbSchema.agents.id, board.agentId));

    const body = await firstRequest();

    expect(body).toMatchObject({ model: 'tiny', temperature: 0.2, max_tokens: 512 });
    expect(body).not.toHaveProperty('agent_core');
  });
});

describe('testing an MCP server', () => {
  const ASK = `mutation ($id: ID!) { testMcpServer(id: $id) { id } }`;
  const READ = `query ($id: ID!) { mcpProbe(id: $id) { status ok tools { name } error } }`;

  async function testOf(server: { id: string; url: string }) {
    const [row] = await db
      .insert(dbSchema.mcpServers)
      .values({ userId: board.userId, slug: server.id, name: server.id, url: server.url })
      .returning();
    const { id } = (await board.person.expectOk(ASK, { id: row.id })).testMcpServer;
    await Promise.all(await takeTests(createTelos({ telosUrl, runnerKey: RUNNER_KEY }), () => {}));
    return (await board.person.expectOk(READ, { id })).mcpProbe;
  }

  it.each(ERAS)('lists what a server offers, %s era', async (era) => {
    const tools = await serveTools('', era);
    expect(await testOf({ id: 'desk', url: tools.url })).toEqual({
      status: 'DONE',
      ok: true,
      tools: [{ name: 'write_file' }, { name: 'recall' }],
      error: null,
    });
  });

  it('says why a server could not be reached', async () => {
    const probe = await testOf({ id: 'gone', url: 'http://127.0.0.1:9/mcp' });
    expect(probe).toMatchObject({ status: 'DONE', ok: false, tools: [] });
    expect(probe.error).toBeTruthy();
  });
});

describe('a deleted todo’s session', () => {
  const PURGE = `mutation ($id: UUID!) { deleteTodo(where: { id: { eq: $id } }, hard: true) { id } }`;

  /** A todo the agent has worked, then deleted for good, its agent's server hooked to hear of it. */
  async function deletedTodo(url: string): Promise<string> {
    await setServers([
      {
        id: 'desk',
        name: 'Desk',
        url,
        hooks: [{ id: 'forget', on: 'sessionDelete', tool: 'recall', args: { session: '{{session.id}}' } }],
      },
    ]);
    const todoId = await board.addTodo('Write it');
    await cycle();
    await board.person.expectOk(PURGE, { id: todoId });
    return todoId;
  }

  async function tell(log: (text: string) => void = () => {}): Promise<void> {
    await Promise.all(await takeSessionDeletes(createTelos({ telosUrl, runnerKey: RUNNER_KEY }), log));
  }

  it.each(ERAS)('is told to the servers that asked, as sessionDelete with the todo’s id, %s era', async (era) => {
    const desk = await serveTools('', era);
    const todoId = await deletedTodo(desk.url);
    expect(desk.recalls).toEqual([]);

    await tell();

    expect(desk.recalls).toEqual([{ session: todoId }]);
    expect(await db.select().from(dbSchema.todoSessions)).toEqual([]);
  });

  it('is kept to try again when the server cannot be reached', async () => {
    const todoId = await deletedTodo('http://127.0.0.1:9/mcp');
    const said: string[] = [];

    await tell((text) => said.push(text));

    const [session] = await db.select().from(dbSchema.todoSessions);
    expect(session).toMatchObject({ todoId, attempts: 1 });
    expect(session.error).toBeTruthy();
    expect(session.retryAt.getTime()).toBeGreaterThan(Date.now());
    expect(said.join('\n')).toContain(todoId);
  });
});

describe('a hook bound to beforeCompact', () => {
  it('is said never to fire, and is kept', async () => {
    const desk = await serveTools('');
    const server = {
      id: 'desk',
      name: 'Desk',
      url: desk.url,
      hooks: [{ id: 'keep', on: 'beforeCompact', tool: 'recall' }],
    };
    await setServers([server]);
    const todoId = await board.addTodo('Write it');
    await cycle();

    const [run] = await runsOf(todoId);
    expect(run.status).toBe('ok');
    const notices = run.events.filter((event: dbSchema.RunEvent) => event.kind === 'notice');
    expect(notices).toEqual([expect.objectContaining({ text: expect.stringMatching(/beforeCompact.*never fires/) })]);
    expect(desk.recalls).toEqual([]);
  });
});

describe('a server the agent names that is gone', () => {
  it('is said on the run, which uses the rest', async () => {
    const desk = await serveTools('');
    await setServers([{ id: 'desk', name: 'Desk', url: desk.url }]);
    await db
      .update(dbSchema.agents)
      .set({ mcpServerSlugs: ['desk', 'gone'] })
      .where(eq(dbSchema.agents.id, board.agentId));
    const todoId = await board.addTodo('Write it');
    let offered: string[] = [];
    llm.script = (_messages, tools) => {
      offered = tools.map((tool) => tool.function.name);
      return { content: 'Done.' };
    };
    await cycle();

    const [run] = await runsOf(todoId);
    expect(run.status).toBe('ok');
    const notices = run.events.filter((event: dbSchema.RunEvent) => event.kind === 'notice');
    expect(notices).toEqual([expect.objectContaining({ text: expect.stringMatching(/"gone".*no longer exists/) })]);
    expect(offered).toContain('desk__recall');
  });
});

describe('the runner inside the server', () => {
  it('works the queue on its own from the key it is handed, and stops when asked', async () => {
    const todoId = await board.addTodo('Write it');
    const runner = startRunner({ telosUrl, runnerKey: RUNNER_KEY, env: {} });
    try {
      await expect.poll(async () => (await runsOf(todoId))[0]?.status, { timeout: 5000 }).toBe('ok');
    } finally {
      await runner.stop();
    }
  });
});

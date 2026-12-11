import { sql } from 'drizzle-orm';
import { boolean, check, doublePrecision, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './users.ts';

// An account's AI config: the one model every run uses, and what its runs may reach. One row per account,
// and a missing row reads as an empty config, so nothing needs seeding. The model's fields are nullable,
// because null is "say nothing" and lets agent-core's own default through (runner/src/spec.ts); `0` and
// `""` are values. What a run is asked to do is its lane's prompt (lanes.promptId), not anything here.
//
// `apiKey` is a secret: written only with `setAiConfigApiKey`, read only by the runner with a claim, and
// sent only to the endpoint it was entered for (agent-core's `resolveApiKey`). The table is the server's
// (SERVER_TABLES): `aiConfig`, `setAiConfig` and `setAiConfigApiKey` are the only ways in, and they are a
// person's.
export const aiConfigs = pgTable(
  'ai_configs',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    // An OpenAI-compatible base URL: Ollama, llama.cpp, vLLM, a hosted API.
    baseUrl: text('base_url'),
    model: text('model'),
    // The model is a remote agent: it runs its own loop and sampling on its server (ai-router), and hands
    // telos's tools back. Said by the model's entry in the endpoint's /models when it was picked.
    remoteAgent: boolean('remote_agent'),
    apiKey: text('api_key'),
    temperature: doublePrecision('temperature'),
    maxTokens: integer('max_tokens'),
    contextLength: integer('context_length'),
    maxToolIterations: integer('max_tool_iterations'),
    // Offer the model only the tools a cheap first pass picks, for servers with more tools than a small
    // context holds.
    toolDiscovery: boolean('tool_discovery'),
    toolSelectModel: text('tool_select_model'),
    /** agent-core's `reasoning_effort`: a level, or "off" for none. */
    reasoningEffort: text('reasoning_effort'),
    // agent-core's `reasoningReplay`: "all", "tool-loop" or "none", null for agent-core's "all".
    reasoningReplay: text('reasoning_replay'),
    requestTimeoutSeconds: integer('request_timeout_seconds'),
    maxRetries: integer('max_retries'),
    // The account's MCP servers a run may reach, by slug (mcp-servers.ts). Null is every server, an empty
    // list is none, a list is exactly those: the three states of the agent spec's `tools.servers`.
    mcpServerSlugs: jsonb('mcp_server_slugs').$type<string[]>(),
    // The MCP door's tools a run has off, by name, as a key's switches are (api_key_tools). Null is the
    // default for a run (door.ts `runToolsOff`): it reads, adds work and leaves notes, and the rest is off
    // until a person turns it on. Kept null rather than written out, so a writing tool added to the door
    // later is off for runs too.
    toolsOff: jsonb('tools_off').$type<string[]>(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check('ck_ai_configs_max_tool_iterations', sql`${t.maxToolIterations} > 0`),
    check('ck_ai_configs_reasoning_replay', sql`${t.reasoningReplay} in ('all', 'tool-loop', 'none')`),
  ],
);

export type AiConfig = typeof aiConfigs.$inferSelect;

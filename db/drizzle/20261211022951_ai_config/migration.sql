CREATE TABLE "ai_configs" (
	"user_id" uuid PRIMARY KEY,
	"base_url" text,
	"model" text,
	"remote_agent" boolean,
	"api_key" text,
	"temperature" double precision,
	"max_tokens" integer,
	"context_length" integer,
	"max_tool_iterations" integer,
	"tool_discovery" boolean,
	"tool_select_model" text,
	"reasoning_effort" text,
	"reasoning_replay" text,
	"request_timeout_seconds" integer,
	"max_retries" integer,
	"mcp_server_slugs" jsonb,
	"tools_off" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_ai_configs_max_tool_iterations" CHECK ("max_tool_iterations" > 0),
	CONSTRAINT "ck_ai_configs_reasoning_replay" CHECK ("reasoning_replay" in ('all', 'tool-loop', 'none'))
);
--> statement-breakpoint
ALTER TABLE "lanes" ADD COLUMN "prompt_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "base_prompt" text;--> statement-breakpoint
CREATE INDEX "idx_lanes_prompt_id" ON "lanes" ("prompt_id");--> statement-breakpoint
ALTER TABLE "ai_configs" ADD CONSTRAINT "ai_configs_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "lanes" ADD CONSTRAINT "lanes_prompt_id_prompts_id_fkey" FOREIGN KEY ("prompt_id") REFERENCES "prompts"("id") ON DELETE SET NULL;--> statement-breakpoint
-- Agents become one AI config per account. Its model settings are the account's agent defaults; what an
-- agent said over them is dropped. What runs may reach (MCP servers, the door's tools) was each agent's
-- alone, so it comes from the agent the most lanes use, the oldest on a tie, rather than opening every
-- server and tool to runs that had fewer.
INSERT INTO "ai_configs" (
  "user_id", "base_url", "model", "remote_agent", "api_key", "temperature", "max_tokens", "context_length",
  "max_tool_iterations", "tool_discovery", "tool_select_model", "reasoning_effort", "reasoning_replay",
  "request_timeout_seconds", "max_retries", "mcp_server_slugs", "tools_off"
)
SELECT
  u.id, d.base_url, d.model, d.remote_agent, d.api_key, d.temperature, d.max_tokens, d.context_length,
  d.max_tool_iterations, d.tool_discovery, d.tool_select_model, d.reasoning_effort, d.reasoning_replay,
  d.request_timeout_seconds, d.max_retries, busiest.mcp_server_slugs, busiest.tools_off
FROM "users" u
LEFT JOIN "agent_defaults" d ON d.user_id = u.id
LEFT JOIN LATERAL (
  SELECT a.mcp_server_slugs, a.tools_off FROM "agents" a
  WHERE a.user_id = u.id
  ORDER BY (SELECT count(*) FROM "lanes" l WHERE l.agent_id = a.id) DESC, a.created_at
  LIMIT 1
) busiest ON true
WHERE d.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM "agents" a WHERE a.user_id = u.id);--> statement-breakpoint
-- A lane is worked with its agent's prompt. An agent with no prompt was told the base layers alone; an
-- empty prompt named after it keeps its lanes worked exactly so (renamed if the name is taken).
INSERT INTO "prompts" ("user_id", "name", "body")
SELECT a.user_id,
  CASE WHEN EXISTS (SELECT 1 FROM "prompts" p WHERE p.user_id = a.user_id AND p.name = a.name)
    THEN a.name || ' (agent ' || left(a.id::text, 8) || ')' ELSE a.name END,
  ''
FROM "agents" a
WHERE a.prompt_id IS NULL AND EXISTS (SELECT 1 FROM "lanes" l WHERE l.agent_id = a.id);--> statement-breakpoint
UPDATE "agents" a SET "prompt_id" = p.id
FROM "prompts" p
WHERE a.prompt_id IS NULL AND p.user_id = a.user_id
  AND p.name IN (a.name, a.name || ' (agent ' || left(a.id::text, 8) || ')') AND p.body = ''
  AND EXISTS (SELECT 1 FROM "lanes" l WHERE l.agent_id = a.id);--> statement-breakpoint
UPDATE "lanes" l SET "prompt_id" = a.prompt_id FROM "agents" a WHERE a.id = l.agent_id;--> statement-breakpoint
-- A saved board names its lanes' prompts in place of their agents.
UPDATE "board_templates" t SET "lanes" = (
  SELECT coalesce(jsonb_agg(
    (lane - 'agentId') || jsonb_build_object('promptId', (SELECT a.prompt_id FROM "agents" a WHERE a.id::text = lane->>'agentId'))
    ORDER BY ord
  ), '[]'::jsonb)
  FROM jsonb_array_elements(t.lanes) WITH ORDINALITY AS e(lane, ord)
);--> statement-breakpoint
-- "Agent instructions" are the base prompt now.
UPDATE "users" SET "base_prompt" = "agent_instructions";--> statement-breakpoint
-- Sessions were per agent; every run of a todo already used the todo's id as its session, and with one AI
-- config there is one set of servers to tell, so one row per todo stays: the earliest opened.
DELETE FROM "todo_sessions" s USING "todo_sessions" k
WHERE s.todo_id = k.todo_id AND (k.opened_at, k.id) < (s.opened_at, s.id);

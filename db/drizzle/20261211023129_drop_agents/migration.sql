-- A renamed MCP server keeps the AI config that named it, as it kept the agents that did.
CREATE OR REPLACE FUNCTION rename_mcp_server() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE ai_configs
  SET mcp_server_slugs = (
    SELECT coalesce(jsonb_agg(CASE WHEN slug.value = to_jsonb(OLD.slug) THEN to_jsonb(NEW.slug) ELSE slug.value END), '[]'::jsonb)
    FROM jsonb_array_elements(mcp_server_slugs) AS slug
  )
  WHERE user_id = NEW.user_id AND mcp_server_slugs @> jsonb_build_array(OLD.slug);
  RETURN NEW;
END;
$$;
--> statement-breakpoint
ALTER TABLE "lanes" DROP CONSTRAINT "lanes_agent_id_agents_id_fkey";--> statement-breakpoint
ALTER TABLE "runs" DROP CONSTRAINT "runs_agent_id_agents_id_fkey";--> statement-breakpoint
ALTER TABLE "todo_sessions" DROP CONSTRAINT "todo_sessions_agent_id_agents_id_fkey";--> statement-breakpoint
DROP TABLE "agents";--> statement-breakpoint
DROP TABLE "agent_defaults";--> statement-breakpoint
DROP INDEX "idx_lanes_agent_id";--> statement-breakpoint
DROP INDEX "idx_runs_agent_id";--> statement-breakpoint
DROP INDEX "idx_todo_sessions_agent_id";--> statement-breakpoint
DROP INDEX "uq_todo_sessions_todo_agent";--> statement-breakpoint
ALTER TABLE "lanes" DROP COLUMN "agent_id";--> statement-breakpoint
ALTER TABLE "runs" DROP COLUMN "agent_id";--> statement-breakpoint
ALTER TABLE "todo_sessions" DROP COLUMN "agent_id";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "agent_instructions";
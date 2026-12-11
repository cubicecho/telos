-- Following GitHub projects is removed. A project that followed one becomes an ordinary project: its lanes
-- and todos stay, and what tied them to GitHub goes. The read-only triggers go first, so nothing below is
-- refused by them.
DROP TRIGGER IF EXISTS "todos_follow_github" ON "todos";--> statement-breakpoint
DROP TRIGGER IF EXISTS "lanes_follow_github" ON "lanes";--> statement-breakpoint
DROP TRIGGER IF EXISTS "projects_follow_github" ON "projects";--> statement-breakpoint
DROP FUNCTION IF EXISTS todos_follow_github();--> statement-breakpoint
DROP FUNCTION IF EXISTS lanes_follow_github();--> statement-breakpoint
DROP FUNCTION IF EXISTS projects_follow_github();--> statement-breakpoint
DROP FUNCTION IF EXISTS refuse_unless_pulled();--> statement-breakpoint
DROP FUNCTION IF EXISTS follows_github(uuid);--> statement-breakpoint
-- A retired lane held no todos and was never shown; routes that pointed at it become null (ON DELETE SET NULL).
DELETE FROM "lanes" WHERE "retired_at" IS NOT NULL;--> statement-breakpoint
-- `github` is no longer an actor: what the sync wrote reads as the system's.
UPDATE "todo_events" SET "actor_kind" = 'system' WHERE "actor_kind" = 'github';--> statement-breakpoint
UPDATE "todo_notes" SET "actor_kind" = 'system' WHERE "actor_kind" = 'github';--> statement-breakpoint
UPDATE "artifacts" SET "actor_kind" = 'system' WHERE "actor_kind" = 'github';--> statement-breakpoint
DROP TABLE "github_connections";--> statement-breakpoint
ALTER TABLE "todos" DROP CONSTRAINT "ck_todos_github_content_kind";--> statement-breakpoint
DROP INDEX "uq_lanes_project_github_option";--> statement-breakpoint
DROP INDEX "uq_projects_user_github_project";--> statement-breakpoint
DROP INDEX "uq_todos_project_github_item";--> statement-breakpoint
ALTER TABLE "lanes" DROP COLUMN "github_option_id";--> statement-breakpoint
ALTER TABLE "lanes" DROP COLUMN "retired_at";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "github_project_id";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "github_field_id";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "github_url";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "github_synced_at";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "github_sync_error";--> statement-breakpoint
ALTER TABLE "todos" DROP COLUMN "github_item_id";--> statement-breakpoint
ALTER TABLE "todos" DROP COLUMN "github_content_id";--> statement-breakpoint
ALTER TABLE "todos" DROP COLUMN "github_content_kind";--> statement-breakpoint
ALTER TABLE "todos" DROP COLUMN "github_url";
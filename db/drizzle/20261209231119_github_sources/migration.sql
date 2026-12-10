ALTER TABLE "lanes" ADD COLUMN "github_option_id" text;--> statement-breakpoint
ALTER TABLE "lanes" ADD COLUMN "retired_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "github_project_id" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "github_field_id" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "github_url" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "github_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "github_sync_error" text;--> statement-breakpoint
ALTER TABLE "todos" ADD COLUMN "github_item_id" text;--> statement-breakpoint
ALTER TABLE "todos" ADD COLUMN "github_content_id" text;--> statement-breakpoint
ALTER TABLE "todos" ADD COLUMN "github_content_kind" text;--> statement-breakpoint
ALTER TABLE "todos" ADD COLUMN "github_url" text;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_lanes_project_github_option" ON "lanes" ("project_id","github_option_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_projects_user_github_project" ON "projects" ("user_id","github_project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_todos_project_github_item" ON "todos" ("project_id","github_item_id");--> statement-breakpoint
ALTER TABLE "todos" ADD CONSTRAINT "ck_todos_github_content_kind" CHECK ("github_content_kind" in ('draft', 'issue', 'pullRequest'));
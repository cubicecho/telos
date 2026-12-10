-- A project that follows a GitHub project takes its board from GitHub, and for now only a pull may change
-- it (server/src/github/pull.ts, which names itself the `github` actor). Anything else that would change
-- a todo's title, description, lane, completion, archive, parent or place, add a todo, or add, rename,
-- move or mark done a lane is refused, with SQLSTATE TLGH1, which the API answers as BAD_USER_INPUT
-- (graphql/handler.ts). Its AI cannot be turned on: a lane's routes would move todos the next pull moves
-- back. Writing back to GitHub lifts all of this.
--
-- Triggers rather than checks in each resolver: a board changes through generated CRUD, hand-written
-- mutations, the runner and other triggers, and a trigger is the one place none of them can forget.
-- Deletes are let through: deleting the project cascades to its lanes and todos, and the next pull puts
-- back anything deleted on its own. A lane's agent, routes, WIP limit and max attempts stay a person's to
-- set, ready for the day agents may work it.
CREATE OR REPLACE FUNCTION follows_github(project uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM projects WHERE id = project AND github_project_id IS NOT NULL);
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION refuse_unless_pulled() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('telos.actor_kind', true) IS DISTINCT FROM 'github' THEN
    RAISE EXCEPTION 'This project follows a GitHub project, so its board changes on GitHub. Change it there; the next sync brings it here.'
      USING ERRCODE = 'TLGH1';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION todos_follow_github() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT follows_github(NEW.project_id) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT'
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.title IS DISTINCT FROM OLD.title
    OR NEW.notes IS DISTINCT FROM OLD.notes
    OR NEW.lane_id IS DISTINCT FROM OLD.lane_id
    OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
    OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
    OR NEW.parent_id IS DISTINCT FROM OLD.parent_id
    OR NEW.position IS DISTINCT FROM OLD.position
  THEN
    PERFORM refuse_unless_pulled();
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER todos_follow_github BEFORE INSERT OR UPDATE ON todos
  FOR EACH ROW EXECUTE FUNCTION todos_follow_github();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION lanes_follow_github() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT follows_github(NEW.project_id) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT'
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.name IS DISTINCT FROM OLD.name
    OR NEW.position IS DISTINCT FROM OLD.position
    OR NEW.is_done IS DISTINCT FROM OLD.is_done
  THEN
    PERFORM refuse_unless_pulled();
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER lanes_follow_github BEFORE INSERT OR UPDATE ON lanes
  FOR EACH ROW EXECUTE FUNCTION lanes_follow_github();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION projects_follow_github() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.github_project_id IS NOT NULL AND NEW.ai_enabled THEN
    RAISE EXCEPTION 'Agents cannot work a project that follows GitHub yet: their routes would move todos that GitHub moves back.'
      USING ERRCODE = 'TLGH1';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER projects_follow_github BEFORE INSERT OR UPDATE ON projects
  FOR EACH ROW EXECUTE FUNCTION projects_follow_github();

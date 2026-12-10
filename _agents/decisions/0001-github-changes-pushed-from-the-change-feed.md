# 0001 — A GitHub-sourced project's changes are made in telos first and pushed from the change feed

Status: Accepted · Date: 2026-12-09 · Decided by: the user

## Context

A project can follow a GitHub project (M12), and GitHub owns its board fields: lane, title,
description, archived, parent and blockers (M14). Telos changes those fields in places that
cannot call GitHub: the `todos_settle_umbrella` trigger moves an umbrella, and `finishRun`
applies a run's outcome in one transaction.

## Decision

Telos makes each change locally, as it does in a local project. A sync job in the server
reads the change feed (`changes(since:)`) and pushes each change of a board field to GitHub.
When a push fails, the next pull restores GitHub's value and the todo's thread gets a note
saying why. GitHub wins any conflict.

## Turned down

| Option | Why not |
|---|---|
| Write-through: call GitHub first, then store what it returns | Triggers and `finishRun`'s transaction cannot call out; each move would wait on GitHub and fail with it |
| A read-only mirror | A lane's routes move todos, so agents could not work a sourced project |
| The sync job as its own process, like the runner | Webhooks (phase 4) have to land on the server anyway, and the server owns the change feed |

## Consequences

Telos stays fast and works while GitHub is down, and nothing that moves a todo needs to know
about GitHub. In exchange, telos and GitHub can disagree for a while, and a change GitHub
refuses is undone by the next pull rather than refused up front. Worth revisiting if people
need GitHub's refusal shown at the moment they make the change.

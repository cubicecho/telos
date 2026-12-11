import type { DB } from '@telos/db';
import * as dbSchema from '@telos/db/schema';
import { and, asc, eq } from 'drizzle-orm';
import { effectiveModel, loadAiConfig } from './ai-config.ts';

// The account's MCP servers a run reaches, worked out where the secrets are:
// the runner is handed rows it can dial, and nothing else is.

/** A server as the runner reads it: `McpServerRow` in runner/src/telos.ts. */
export interface RunnerServer {
  /** The slug, which the server's tools are named under. */
  id: string;
  name: string;
  url: string;
  headers?: Record<string, string>;
  hiddenTools?: string[];
  hooks?: unknown[];
  connectTimeoutMs?: number;
  callTimeoutMs?: number;
  idleTimeoutMs?: number;
}

/** The servers a run reaches, and what the AI config's list named that is not there. */
export interface RunServers {
  servers: RunnerServer[];
  /** One line for each slug that names no server, for the run to show. */
  notices: string[];
}

/**
 * A registry row as the runner reads one, secrets included.
 *
 * @param server - The row.
 * @returns It, with what is empty left out.
 */
export function runnerServer(server: dbSchema.McpServer): RunnerServer {
  return {
    id: server.slug,
    name: server.name,
    url: server.url,
    ...(Object.keys(server.headers).length > 0 ? { headers: server.headers } : {}),
    ...(server.hiddenTools.length > 0 ? { hiddenTools: server.hiddenTools } : {}),
    ...(server.hooks.length > 0 ? { hooks: server.hooks } : {}),
    ...(server.connectTimeoutMs === null ? {} : { connectTimeoutMs: server.connectTimeoutMs }),
    ...(server.callTimeoutMs === null ? {} : { callTimeoutMs: server.callTimeoutMs }),
    ...(server.idleTimeoutMs === null ? {} : { idleTimeoutMs: server.idleTimeoutMs }),
  };
}

/**
 * The servers a run may reach, by the AI config's list. The list is one of three things: absent (null),
 * which is every server the account has; empty, which is none; or slugs, which is exactly those. A list
 * only ever narrows: a slug that names no server is dropped and said, never read as "all". A server
 * switched off is left out without a word, since switching it off was the word.
 *
 * In slug order whatever order the list is in, so the tools a run is offered come in the same order every
 * time and the prompt's prefix stays cacheable.
 *
 * @param db - The database, or the transaction the run is claimed in.
 * @param userId - Whose servers.
 * @param slugs - The AI config's list, or null for every server.
 * @returns The servers, and a notice for each slug that resolved to nothing.
 */
export async function serversFor(db: DB, userId: string, slugs: unknown): Promise<RunServers> {
  const named = Array.isArray(slugs) ? slugs.filter((slug): slug is string => typeof slug === 'string') : null;
  if (named !== null && named.length === 0) {
    return { servers: [], notices: [] };
  }
  const registry: dbSchema.McpServer[] = await db
    .select()
    .from(dbSchema.mcpServers)
    .where(eq(dbSchema.mcpServers.userId, userId))
    .orderBy(asc(dbSchema.mcpServers.slug));
  const known = new Set(registry.map((server) => server.slug));
  const wanted = named === null ? null : new Set(named);
  const servers = registry
    .filter((server) => server.enabled && (wanted === null || wanted.has(server.slug)))
    .map(runnerServer);
  const notices = [...(wanted ?? [])]
    .filter((slug) => known.has(slug) === false)
    .sort()
    .map((slug) => `The AI config names an MCP server "${slug}" that no longer exists, so it was left out.`);
  return { servers, notices };
}

/**
 * What the runner is handed to work a lane's todo: the account's AI config, key included, the lane's
 * prompt, and the servers the config reaches.
 *
 * @param db - The database, or the transaction the run is claimed in.
 * @param lane - The lane, with whose it is and its prompt.
 * @returns The config's fields, the prompt's body, the servers as JSON, what to say about them, and the
 * model it resolves to, for the run's record.
 */
export async function runnerAi(db: DB, lane: Pick<dbSchema.Lane, 'userId' | 'promptId'>) {
  const config = await loadAiConfig(db, lane.userId);
  const { servers, notices } = await serversFor(db, lane.userId, config?.mcpServerSlugs ?? null);
  // Its owner's, as the foreign key's guard (write-guards.ts) already holds; said again here so a run can
  // never be told another account's prompt.
  const [prompt] = lane.promptId
    ? await db
        .select({ body: dbSchema.prompts.body })
        .from(dbSchema.prompts)
        .where(and(eq(dbSchema.prompts.id, lane.promptId), eq(dbSchema.prompts.userId, lane.userId)))
    : [];
  return {
    config,
    prompt: prompt?.body.trim() ? prompt.body : null,
    mcpServers: JSON.stringify(servers),
    mcpNotices: notices,
    resolvedModel: effectiveModel(config),
  };
}

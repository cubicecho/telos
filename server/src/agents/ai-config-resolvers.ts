import { ReasoningReplay } from '@cubicecho/agent-core';
import * as dbSchema from '@telos/db/schema';
import { resolveConfig } from '@telos/runner/spec';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import type { MutationResolvers, QueryResolvers } from '../../__generated__/resolvers.ts';
import { requireAi } from '../ai/gate.ts';
import { badInput } from '../core/errors.ts';
import { attachResolvers } from '../graphql/attach-resolvers.ts';
import { DOOR_TOOL_NAMES } from '../mcp/door.ts';
import { CONFIG_FIELDS, loadAiConfig } from './ai-config.ts';

// The account's AI config (db/src/models/ai-configs.ts): the one model every run uses, and what its runs
// may reach. Read and set by a person in Settings → AI, and closed to AI and the runner by
// graphql/permissions.ts. The table generates nothing, so a missing row can read as an empty config and a
// save can be one upsert of the whole of it. The key is write-only: `hasApiKey` says whether there is one.
//
// Applied only when the instance has AI on.

// biome-ignore lint/suspicious/noExplicitAny: drizzle-orm 1.0 table/column type compat
type AnyRow = any;

const AI_CONFIG_SDL = parse(`
  """
  The model every run uses, and what runs may reach. A field left blank falls to agent-core's own
  default. Blank is null: zero and an empty string are values.
  """
  type AiConfig {
    "Your account's id: there is one AI config per account."
    id: ID!
    baseUrl: String
    model: String
    "Whether the model is a remote agent, as its entry in the endpoint's models said when it was picked."
    remoteAgent: Boolean
    temperature: Float
    maxTokens: Int
    contextLength: Int
    maxToolIterations: Int
    toolDiscovery: Boolean
    toolSelectModel: String
    reasoningEffort: String
    reasoningReplay: String
    requestTimeoutSeconds: Int
    maxRetries: Int
    "The MCP servers runs reach, by slug. Null is every server; an empty list is none."
    mcpServerSlugs: [String!]
    """
    The MCP door's tools runs have off, by name. Null is a run's default: every read, and adding work and
    notes, on; the rest off.
    """
    toolsOff: [String!]
    "Whether an API key is stored. The key itself is never readable."
    hasApiKey: Boolean!
    "What a run is given: these, with agent-core's own beneath what is blank."
    resolved: ResolvedAiSettings!
    "What a field left blank falls to: agent-core's own defaults."
    builtIn: ResolvedAiSettings!
  }

  "Model settings as a run is given them. An empty baseUrl or model is none."
  type ResolvedAiSettings {
    baseUrl: String!
    model: String!
    "Whether the model is a remote agent, which runs its own loop and sampling on its server."
    remoteAgent: Boolean!
    temperature: Float!
    "Zero sends no ceiling and leaves it to the endpoint."
    maxTokens: Int!
    "Zero asks the endpoint."
    contextLength: Int!
    maxToolIterations: Int!
    toolDiscovery: Boolean!
    "Empty is none: tools are not preselected."
    toolSelectModel: String!
    "Empty or off sends none: the endpoint's own."
    reasoningEffort: String!
    """
    Which of the model's messages carry its thinking back to it: all, tool-loop
    (only while it is calling tools) or none.
    """
    reasoningReplay: String!
    "Null is no limit."
    requestTimeoutSeconds: Int
    maxRetries: Int!
  }

  "Your AI config, whole: a field left out or null is blank."
  input AiConfigInput {
    baseUrl: String
    model: String
    remoteAgent: Boolean
    temperature: Float
    maxTokens: Int
    contextLength: Int
    maxToolIterations: Int
    toolDiscovery: Boolean
    toolSelectModel: String
    reasoningEffort: String
    reasoningReplay: String
    requestTimeoutSeconds: Int
    maxRetries: Int
    mcpServerSlugs: [String!]
    toolsOff: [String!]
  }

  extend type Query {
    "The model every run uses, and what runs may reach."
    aiConfig: AiConfig!
  }

  extend type Mutation {
    "Replaces your AI config."
    setAiConfig(values: AiConfigInput!): AiConfig!
    "Stores the AI config's API key, or clears it with null. It is sent only to the config's endpoint."
    setAiConfigApiKey(apiKey: String): AiConfig!
  }
`);

type ConfigField = (typeof CONFIG_FIELDS)[number];
type ConfigValues = Partial<Record<ConfigField, string | number | boolean | null>> & {
  mcpServerSlugs?: readonly string[] | null;
  toolsOff?: readonly string[] | null;
};

/**
 * The config as a person reads it: without the key, with what it resolves to.
 *
 * @param userId - Whose.
 * @param row - The row, or null for none.
 * @returns The `AiConfig` value.
 */
function visible(userId: string, row: dbSchema.AiConfig | null) {
  const own = Object.fromEntries(CONFIG_FIELDS.map((field) => [field, row?.[field] ?? null])) as {
    [F in ConfigField]: dbSchema.AiConfig[F] | null;
  };
  return {
    id: userId,
    ...own,
    mcpServerSlugs: row?.mcpServerSlugs ?? null,
    toolsOff: row?.toolsOff ?? null,
    hasApiKey: !!row?.apiKey,
    resolved: settings(row),
    builtIn: settings(null),
  };
}

/**
 * What a config resolves to, blanks filled.
 *
 * @param row - The config, or null for agent-core's own alone.
 * @returns A `ResolvedAiSettings` value.
 */
function settings(row: dbSchema.AiConfig | null) {
  const { config, remoteAgent } = resolveConfig(row);
  return {
    baseUrl: config.baseUrl,
    model: config.model,
    remoteAgent,
    temperature: config.temperature,
    maxTokens: config.maxTokens,
    contextLength: config.contextLength,
    maxToolIterations: config.maxToolIterations,
    toolDiscovery: config.toolDiscovery !== 'eager',
    toolSelectModel: config.toolSelectModel,
    reasoningEffort: config.reasoningEffort ?? '',
    reasoningReplay: config.reasoningReplay ?? ReasoningReplay.All,
    requestTimeoutSeconds: config.requestTimeoutSeconds ?? null,
    maxRetries: config.maxRetries,
  };
}

/**
 * The door's tools a run has off, as stored: null for a run's default, or a list. A name the door does
 * not have would be a switch that switches nothing, so it is refused, as `setApiKeyTools` refuses it for a
 * key; so is a name given twice.
 *
 * @param names - What was sent.
 * @returns The list to store.
 */
function toolsOffOf(names: readonly string[] | null | undefined): string[] | null {
  if (names == null) return null;
  const unknown = names.filter((name) => !DOOR_TOOL_NAMES.has(name));
  if (unknown.length > 0) throw badInput(`The MCP door has no tool ${unknown.join(', ')}.`);
  const repeated = names.filter((name, index) => names.indexOf(name) !== index);
  if (repeated.length > 0) throw badInput(`toolsOff names ${[...new Set(repeated)].join(', ')} more than once.`);
  return [...names];
}

/**
 * The input as a row's columns: strings trimmed, blank strings null, and every value the agent spec would
 * drop refused with what is wrong.
 *
 * @param values - What was sent.
 * @returns The columns.
 */
function columns(values: ConfigValues) {
  const row = Object.fromEntries(
    CONFIG_FIELDS.map((field) => {
      const value = values[field];
      if (typeof value === 'string') return [field, value.trim() || null];
      return [field, value ?? null];
    }),
  ) as Record<ConfigField, string | number | boolean | null>;
  // The runner drops a value the spec will not take; better to say so now.
  const { warnings } = resolveConfig(row as dbSchema.AiConfig);
  if (warnings.length > 0) throw badInput(warnings.join('; '));
  if (typeof row.maxToolIterations === 'number' && row.maxToolIterations < 1) {
    throw badInput('Tool iterations must be at least 1.');
  }
  const slugs = values.mcpServerSlugs == null ? null : [...new Set(values.mcpServerSlugs.map((slug) => slug.trim()))];
  return { ...row, mcpServerSlugs: slugs, toolsOff: toolsOffOf(values.toolsOff) };
}

/**
 * Adds the account's AI config to the schema.
 *
 * @param schema - The schema so far.
 * @returns The schema with `aiConfig` and its two mutations.
 */
export function applyAiConfigExtension(schema: GraphQLSchema): GraphQLSchema {
  const extendedSchema = extendSchema(schema, AI_CONFIG_SDL);
  const queries: QueryResolvers = {};
  const mutations: MutationResolvers = {};

  queries.aiConfig = async (_parent, _args, context) => {
    const userId = await requireAi(context);
    return visible(userId, await loadAiConfig(context.db, userId));
  };

  mutations.setAiConfig = async (_parent, args, context) => {
    const userId = await requireAi(context);
    const set = columns(args.values);
    const [row] = await (context.db as AnyRow)
      .insert(dbSchema.aiConfigs)
      .values({ userId, ...set })
      .onConflictDoUpdate({ target: dbSchema.aiConfigs.userId, set: { ...set, updatedAt: new Date() } })
      .returning();
    return visible(userId, row);
  };

  mutations.setAiConfigApiKey = async (_parent, args, context) => {
    const userId = await requireAi(context);
    const apiKey = args.apiKey?.trim() || null;
    const [row] = await (context.db as AnyRow)
      .insert(dbSchema.aiConfigs)
      .values({ userId, apiKey })
      .onConflictDoUpdate({ target: dbSchema.aiConfigs.userId, set: { apiKey, updatedAt: new Date() } })
      .returning();
    return visible(userId, row);
  };

  return attachResolvers(extendedSchema, { Query: queries, Mutation: mutations });
}

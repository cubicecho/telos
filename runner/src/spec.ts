import {
  type AgentSpec,
  defineSpecColumns,
  NO_KEY,
  parseSpec,
  type RemoteAgentParams,
  type ResolvedAgent,
  resolveAgentSpec,
  resolveApiKey,
  ToolDiscovery,
} from '@cubicecho/agent-core';

// The account's AI config as an agent spec document, read with agent-core's spec rules. Absent falls to
// agent-core's own and nothing else does, so a stored `temperature: 0` is a temperature of zero and only a
// null passes the question down. What the config does not say is agent-core's `AGENT_DEFAULTS`.
//
// The server reads this too (`@telos/runner/spec`), so what Settings says a run will be given and what a
// run is given are worked out by the same code.

/** The AI config's model settings as telos stores them. Null says nothing. */
export interface ConfigLayer {
  baseUrl?: string | null;
  model?: string | null;
  temperature?: number | null;
  maxTokens?: number | null;
  contextLength?: number | null;
  maxToolIterations?: number | null;
  /** On is agent-core's `ondemand` discovery, off its `eager`. */
  toolDiscovery?: boolean | null;
  toolSelectModel?: string | null;
  /** A level, or "off" for none. */
  reasoningEffort?: string | null;
  /** agent-core's `reasoningReplay`: "all", "tool-loop" or "none". */
  reasoningReplay?: string | null;
  requestTimeoutSeconds?: number | null;
  maxRetries?: number | null;
  /** Whether the model is a remote agent. The agent spec has no such field, so it is read beside it. */
  remoteAgent?: boolean | null;
}

/** The config with its key, which no spec carries and `resolveApiKey` applies afterwards. */
export interface KeyedLayer extends ConfigLayer {
  apiKey?: string | null;
}

/** What the config resolves to, and what the document said along the way. */
export interface ResolvedConfig {
  /** What `runAgentLoop` takes, key included. */
  config: ResolvedAgent;
  /** Whether its model is a remote agent, run through `remoteAgentConfig`. */
  remoteAgent: boolean;
  /** Values the spec would not take, dropped: one line each, for the run to show. */
  warnings: string[];
}

/**
 * Which column feeds which spec field. A null is absent, which is the only
 * "inherit" a layer stores, so no column needs a marker of its own.
 */
const COLUMNS = defineSpecColumns<ConfigLayer>({
  baseUrl: { path: 'endpoint.baseUrl' },
  requestTimeoutSeconds: { path: 'endpoint.requestTimeoutSeconds' },
  model: { path: 'model.model' },
  maxTokens: { path: 'model.maxTokens' },
  temperature: { path: 'model.temperature' },
  contextLength: { path: 'model.contextLength' },
  reasoningEffort: { path: 'model.reasoningEffort' },
  reasoningReplay: { path: 'model.reasoningReplay' },
  toolDiscovery: { path: 'tools.discovery', toSpec: (on) => (on ? 'ondemand' : 'eager') },
  maxToolIterations: { path: 'tools.maxIterations' },
  maxRetries: { path: 'retry.maxRetries' },
  toolSelectModel: { path: 'tasks.toolSelect.model' },
});

/**
 * The stored config as an agent spec document, saying only what the row says.
 *
 * @param layer - The row.
 * @returns The document, which `parseSpec` has not yet read.
 */
export function specLayer(layer: ConfigLayer): AgentSpec {
  return COLUMNS.toLayer(layer);
}

/**
 * The account's AI config, resolved, with its key.
 *
 * @param config - The config, or null where the account has set none.
 * @returns The flat config, and what was dropped on the way.
 *
 * @remarks
 * The environment is not asked for a key, because the runner's environment is the instance's, and its key
 * is nobody's account's.
 */
export function resolveConfig(config: KeyedLayer | null): ResolvedConfig {
  const warnings: string[] = [];
  const layers: AgentSpec[] = [];
  if (config) {
    const parsed = parseSpec(specLayer(config));
    warnings.push(...parsed.warnings);
    if (parsed.spec) layers.push(parsed.spec);
  }
  const resolved = resolveAgentSpec(layers);
  resolved.apiKey = resolveApiKey(
    { baseUrl: config?.baseUrl ?? undefined, apiKey: config?.apiKey ?? undefined },
    undefined,
    {},
  );
  return { config: resolved, remoteAgent: config?.remoteAgent ?? false, warnings };
}

/**
 * What `runAgentLoop` takes for a remote agent: the resolved agent, less the
 * sampling and the side work that are the remote agent's own.
 */
export type RemoteAgentConfig = Omit<
  ResolvedAgent,
  'temperature' | 'maxTokens' | 'reasoningEffort' | 'reasoningReplay' | 'remoteAgent'
> &
  RemoteAgentParams;

/**
 * A resolved agent as a remote agent is run: one that runs its own loop on its
 * server (ai-router) and hands telos's tools back.
 *
 * @param config - What `resolveConfig` made of the AI config.
 * @returns The same agent with `remoteAgent` on, and no temperature, max
 * tokens, reasoning effort or reasoning replay, so the remote agent's own
 * sampling wins and its server refuses nothing it did not choose. Tools go out
 * eagerly and none are picked first, since loading and picking are its server's.
 *
 * @remarks
 * Not a second resolve: the config is resolved once, by `resolveConfig`, and
 * this only sets aside what a remote agent decides itself.
 */
export function remoteAgentConfig(config: ResolvedAgent): RemoteAgentConfig {
  const {
    temperature: _temperature,
    maxTokens: _maxTokens,
    reasoningEffort: _reasoningEffort,
    reasoningReplay: _reasoningReplay,
    remoteAgent: _remoteAgent,
    ...kept
  } = config;
  return { ...kept, remoteAgent: true, toolDiscovery: ToolDiscovery.Eager, toolSelectModel: '' };
}

/**
 * The key to send to one endpoint: the AI config's, and only to its own endpoint, so a key is never sent
 * to a host it was not entered for.
 *
 * @param baseUrl - Where the request goes.
 * @param config - The account's AI config, if any.
 * @returns The key, or null where none is to be sent.
 */
export function keyFor(baseUrl: string, config: KeyedLayer | null): string | null {
  const key = resolveApiKey(
    { baseUrl },
    config ? { baseUrl: config.baseUrl ?? '', apiKey: config.apiKey ?? '' } : undefined,
    {},
  );
  return key === NO_KEY ? null : key;
}

/**
 * Why a run cannot start with the config as it resolves, or null when it can.
 *
 * @param config - The resolved config.
 * @returns The reason.
 */
export function unrunnable(config: Pick<ResolvedAgent, 'baseUrl' | 'model'>): string | null {
  const missing = [config.baseUrl.trim() ? null : 'endpoint', config.model.trim() ? null : 'model'].filter(Boolean);
  if (missing.length === 0) return null;
  return `The AI config has no ${missing.join(' and no ')}: set one in Settings → AI.`;
}

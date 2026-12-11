import type { AiConfigFieldsFragment, AiConfigInput, ResolvedAiSettingsFieldsFragment } from '@/__generated__/graphql';

// The account's AI config as its form holds it, and back. Every setting is
// typed as text and read on the way out, so a cleared box is null: agent-core's
// own default ("inherit" in the selects). Zero and an empty model are never
// what a blank means.

/** Tool discovery, which can be left to agent-core's default as well as on or off. */
export type Discovery = 'inherit' | 'on' | 'off';

/** The model settings of the AI config. */
export interface LayerDraft {
  baseUrl: string;
  /** Null as well as blank: the model picker's blank row writes null. */
  model: string | null;
  /**
   * Whether the model is a remote agent, which runs its own loop and sampling.
   * Never typed: picking a model sets it from the model's entry, and clearing
   * the model sets it back to null.
   */
  remoteAgent: boolean | null;
  temperature: string;
  maxTokens: string;
  contextLength: string;
  maxToolIterations: string;
  toolDiscovery: Discovery;
  /** Null as well as blank, as `model` is. */
  toolSelectModel: string | null;
  /** 'inherit', or a level as agent-core takes it, "off" among them. */
  reasoningEffort: string;
  /** 'inherit', or agent-core's "all", "tool-loop" or "none". */
  reasoningReplay: string;
  requestTimeoutSeconds: string;
  maxRetries: string;
}

/** The whole AI config as its form holds it. */
export interface ConfigDraft extends LayerDraft {
  /**
   * The slugs of the account's MCP servers runs may reach: null is every one,
   * whatever is added later; a list is exactly those, and an empty one is none.
   */
  mcpServerSlugs: string[] | null;
  /**
   * The MCP door's tools switched off for runs: null is the run default
   * (reading, adding work and notes), whatever the door adds later; a list is
   * exactly those off, and an empty one is every tool a run may have.
   */
  toolsOff: string[] | null;
}

/** What a layer of settings is, stored. */
export type StoredLayer = { [K in Exclude<keyof AiConfigInput, 'mcpServerSlugs' | 'toolsOff'>]?: AiConfigInput[K] };

/** What a blank resolves to: the config's `builtIn`. */
export type Inherited = ResolvedAiSettingsFieldsFragment;

const numberText = (value: number | null | undefined) => (value == null ? '' : String(value));

/**
 * A stored list of names: the config's MCP servers or its tools off.
 *
 * @param stored - The list, as it came back.
 * @returns The names, or null where none is stored.
 */
export function readServerSlugs(stored: unknown): string[] | null {
  return Array.isArray(stored) ? stored.filter((slug): slug is string => typeof slug === 'string') : null;
}

/**
 * A stored layer as its form holds it.
 *
 * @param layer - The config, or nothing where none is set.
 * @returns The draft.
 */
export function toLayerDraft(layer: StoredLayer | null | undefined): LayerDraft {
  const discovery = layer?.toolDiscovery;
  return {
    baseUrl: layer?.baseUrl ?? '',
    model: layer?.model ?? '',
    remoteAgent: layer?.remoteAgent ?? null,
    temperature: numberText(layer?.temperature),
    maxTokens: numberText(layer?.maxTokens),
    contextLength: numberText(layer?.contextLength),
    maxToolIterations: numberText(layer?.maxToolIterations),
    toolDiscovery: discovery == null ? 'inherit' : discovery ? 'on' : 'off',
    toolSelectModel: layer?.toolSelectModel ?? '',
    reasoningEffort: layer?.reasoningEffort ?? 'inherit',
    reasoningReplay: layer?.reasoningReplay ?? 'inherit',
    requestTimeoutSeconds: numberText(layer?.requestTimeoutSeconds),
    maxRetries: numberText(layer?.maxRetries),
  };
}

/**
 * The AI config as its form holds it.
 *
 * @param config - The config, or nothing while it loads.
 * @returns The draft.
 */
export function toConfigDraft(config: AiConfigFieldsFragment | null | undefined): ConfigDraft {
  return {
    ...toLayerDraft(config),
    mcpServerSlugs: readServerSlugs(config?.mcpServerSlugs),
    toolsOff: readServerSlugs(config?.toolsOff),
  };
}

const orNull = (value: string | null) => (value === null || value.trim() === '' ? null : value.trim());
const numberOrNull = (value: string) => (value.trim() === '' ? null : Number(value));

/** A layer's draft as what is stored: every field stated, blank as null. */
export function fromLayerDraft(draft: LayerDraft): Required<StoredLayer> {
  return {
    baseUrl: orNull(draft.baseUrl),
    model: orNull(draft.model),
    remoteAgent: draft.remoteAgent,
    temperature: numberOrNull(draft.temperature),
    maxTokens: numberOrNull(draft.maxTokens),
    contextLength: numberOrNull(draft.contextLength),
    maxToolIterations: numberOrNull(draft.maxToolIterations),
    toolDiscovery: draft.toolDiscovery === 'inherit' ? null : draft.toolDiscovery === 'on',
    toolSelectModel: orNull(draft.toolSelectModel),
    reasoningEffort: draft.reasoningEffort === 'inherit' ? null : orNull(draft.reasoningEffort),
    reasoningReplay: draft.reasoningReplay === 'inherit' ? null : orNull(draft.reasoningReplay),
    requestTimeoutSeconds: numberOrNull(draft.requestTimeoutSeconds),
    maxRetries: numberOrNull(draft.maxRetries),
  };
}

/** What `setAiConfig` sends: the whole config, blank as null. */
export function fromConfigDraft(draft: ConfigDraft): AiConfigInput {
  return { ...fromLayerDraft(draft), mcpServerSlugs: draft.mcpServerSlugs, toolsOff: draft.toolsOff };
}

/** Placeholders for a layer's blank fields: what each would be. */
export type LayerHints = Record<Exclude<keyof LayerDraft, 'toolDiscovery' | 'remoteAgent'>, string> & {
  toolDiscovery: string;
};

/**
 * What each blank field of a layer stands for, as placeholder text.
 *
 * @param inherited - What a blank resolves to, or nothing while it loads.
 * @returns One line per field.
 */
export function layerHints(inherited: Inherited | null | undefined): LayerHints {
  if (!inherited) {
    return {
      baseUrl: '',
      model: '',
      temperature: '',
      maxTokens: '',
      contextLength: '',
      maxToolIterations: '',
      toolDiscovery: '',
      toolSelectModel: '',
      reasoningEffort: '',
      reasoningReplay: '',
      requestTimeoutSeconds: '',
      maxRetries: '',
    };
  }
  const none = 'None';
  // Zero is a value, and for these two it says "leave it to the endpoint".
  const orEndpoint = (value: number, zero: string) => (value === 0 ? zero : String(value));
  return {
    baseUrl: inherited.baseUrl || none,
    model: inherited.model || none,
    temperature: String(inherited.temperature),
    maxTokens: orEndpoint(inherited.maxTokens, 'No limit'),
    contextLength: orEndpoint(inherited.contextLength, 'Ask the endpoint'),
    maxToolIterations: String(inherited.maxToolIterations),
    toolDiscovery: inherited.toolDiscovery ? 'on' : 'off',
    toolSelectModel: inherited.toolSelectModel || 'None',
    reasoningEffort: inherited.reasoningEffort || 'off',
    reasoningReplay: inherited.reasoningReplay,
    requestTimeoutSeconds: numberText(inherited.requestTimeoutSeconds) || 'No limit',
    maxRetries: String(inherited.maxRetries),
  };
}

/**
 * The model the config runs when that model is a remote agent.
 *
 * @param draft - The model and its flag, as the form holds them.
 * @returns The model's id, empty when none is named, or null when it is not a remote agent.
 */
export function remoteModel(draft: Pick<LayerDraft, 'model' | 'remoteAgent'>): string | null {
  return draft.remoteAgent ? (draft.model?.trim() ?? '') : null;
}

/**
 * A validator for a number typed as text: blank is fine unless `required`,
 * anything else must be a number, whole when `integer`, at least `min` and at
 * most `max`.
 */
export function numberRule({
  min,
  max,
  integer = true,
  required = false,
}: {
  min: number;
  max?: number;
  integer?: boolean;
  required?: boolean;
}) {
  return ({ value }: { value: string }): string | undefined => {
    if (value.trim() === '') return required ? 'Required.' : undefined;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return 'Must be a number.';
    if (integer && !Number.isInteger(parsed)) return 'Must be a whole number.';
    if (parsed < min) return `Must be at least ${min}.`;
    if (max !== undefined && parsed > max) return `Must be at most ${max}.`;
    return undefined;
  };
}

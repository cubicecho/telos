import { AGENT_DEFAULTS, AGENT_SPEC, NO_KEY } from '@cubicecho/agent-core';
import { describe, expect, it } from 'vitest';
import { keyFor, remoteAgentConfig, resolveConfig, specLayer, unrunnable } from '../spec.ts';

// The account's AI config says what it says; agent-core's own fill what it does not.

const CONFIG = {
  baseUrl: 'http://llm.local/v1',
  model: 'qwen',
  apiKey: 'config-key',
  temperature: 0.4,
  maxTokens: 2048,
  requestTimeoutSeconds: 120,
  maxRetries: 2,
  toolDiscovery: true,
  toolSelectModel: 'tiny',
};

describe('resolveConfig', () => {
  it('keeps what the config says, and fills what it leaves null from agent-core', () => {
    const { config, warnings } = resolveConfig({ ...CONFIG, maxToolIterations: null });
    expect(warnings).toEqual([]);
    expect(config).toMatchObject({
      baseUrl: 'http://llm.local/v1',
      model: 'qwen',
      temperature: 0.4,
      maxTokens: 2048,
      requestTimeoutSeconds: 120,
      maxRetries: 2,
      toolDiscovery: 'ondemand',
      toolSelectModel: 'tiny',
      maxToolIterations: AGENT_DEFAULTS.maxToolIterations,
    });
  });

  it('reads zero and off as values, not as "unset"', () => {
    const { config } = resolveConfig({ ...CONFIG, temperature: 0, maxTokens: 0, maxRetries: 0, toolDiscovery: false });
    expect(config).toMatchObject({ temperature: 0, maxTokens: 0, maxRetries: 0, toolDiscovery: 'eager' });
  });

  it('passes a reasoning effort down, off included', () => {
    expect(resolveConfig({ ...CONFIG, reasoningEffort: 'high' }).config.reasoningEffort).toBe('high');
    expect(resolveConfig({ ...CONFIG, reasoningEffort: 'off' }).config.reasoningEffort).toBe('off');
    expect(resolveConfig(CONFIG).config.reasoningEffort).toBeUndefined();
  });

  it('passes a reasoning replay down, and refuses one it does not know', () => {
    expect(resolveConfig({ ...CONFIG, reasoningReplay: 'tool-loop' }).config.reasoningReplay).toBe('tool-loop');
    // Unsaid, agent-core's own default ("all") applies in the loop.
    expect(resolveConfig(CONFIG).config.reasoningReplay).toBeUndefined();
    const { warnings } = resolveConfig({ ...CONFIG, reasoningReplay: 'some' });
    expect(warnings[0]).toMatch(/^model\.reasoningReplay/);
  });

  it('is agent-core’s own where the account has no config', () => {
    const { config, remoteAgent, warnings } = resolveConfig(null);
    expect(config).toMatchObject({
      baseUrl: '',
      model: '',
      temperature: AGENT_DEFAULTS.temperature,
      maxTokens: AGENT_DEFAULTS.maxTokens,
      maxRetries: AGENT_DEFAULTS.maxRetries,
      toolDiscovery: AGENT_DEFAULTS.toolDiscovery,
    });
    expect(config.requestTimeoutSeconds).toBeUndefined();
    expect(config.apiKey).toBe(NO_KEY);
    expect(remoteAgent).toBe(false);
    expect(warnings).toEqual([]);
  });

  it('sends the key to the config’s endpoint', () => {
    expect(resolveConfig(CONFIG).config.apiKey).toBe('config-key');
    expect(resolveConfig({ ...CONFIG, apiKey: null }).config.apiKey).toBe(NO_KEY);
  });

  it('never reaches for the environment’s key', () => {
    const before = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = 'instance-key';
    try {
      expect(resolveConfig({ baseUrl: 'http://a/v1', model: 'm' }).config.apiKey).toBe(NO_KEY);
      expect(resolveConfig(null).config.apiKey).toBe(NO_KEY);
    } finally {
      if (before === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = before;
    }
  });

  it('drops a value the spec will not take, and says so', () => {
    const { config, warnings } = resolveConfig({ ...CONFIG, temperature: 5 });
    expect(config.temperature).toBe(AGENT_DEFAULTS.temperature);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/temperature/);
    expect(warnings[0]).not.toMatch(/^(agent|defaults):/);
  });

  it('says whether the model is a remote agent, as the config does', () => {
    expect(resolveConfig({ ...CONFIG, remoteAgent: true }).remoteAgent).toBe(true);
    expect(resolveConfig({ ...CONFIG, remoteAgent: false }).remoteAgent).toBe(false);
    expect(resolveConfig({ ...CONFIG, remoteAgent: null }).remoteAgent).toBe(false);
    expect(resolveConfig(CONFIG).remoteAgent).toBe(false);
  });
});

describe('remoteAgentConfig', () => {
  it('leaves a remote agent its own sampling and side work, and keeps the rest of the config', () => {
    const tuned = {
      ...CONFIG,
      model: 'triage',
      contextLength: 32768,
      reasoningEffort: 'high',
      reasoningReplay: 'tool-loop',
      maxToolIterations: 7,
    };
    const { config: resolved } = resolveConfig(tuned);
    const config = remoteAgentConfig(resolved);
    expect(config).toMatchObject({
      remoteAgent: true,
      baseUrl: 'http://llm.local/v1',
      model: 'triage',
      apiKey: 'config-key',
      requestTimeoutSeconds: 120,
      maxRetries: 2,
      maxToolIterations: 7,
      toolDiscovery: 'eager',
      toolSelectModel: '',
    });
    for (const field of ['temperature', 'maxTokens', 'reasoningEffort', 'reasoningReplay']) {
      expect(config).not.toHaveProperty(field);
    }
    // The resolved config is not written to: a local run of it is unchanged.
    expect(resolved).toMatchObject({ temperature: 0.4, maxTokens: 2048, toolDiscovery: 'ondemand' });
  });
});

describe('specLayer', () => {
  it('writes only what the row says', () => {
    expect(specLayer({ baseUrl: null, model: 'm', toolDiscovery: null })).toEqual({
      spec: AGENT_SPEC,
      model: { model: 'm' },
    });
  });
});

describe('unrunnable', () => {
  it('names what the AI config resolves without', () => {
    expect(unrunnable({ baseUrl: '', model: '' })).toBe(
      'The AI config has no endpoint and no model: set one in Settings → AI.',
    );
    expect(unrunnable({ baseUrl: 'http://a', model: ' ' })).toMatch(/^The AI config has no model:/);
    expect(unrunnable({ baseUrl: '', model: 'm' })).toMatch(/^The AI config has no endpoint:/);
    expect(unrunnable({ baseUrl: 'http://a', model: 'm' })).toBeNull();
  });
});

describe('keyFor', () => {
  it('sends the config’s key only to the config’s endpoint', () => {
    expect(keyFor('http://llm.local/v1', CONFIG)).toBe('config-key');
    expect(keyFor('http://llm.local/v1/', CONFIG)).toBe('config-key');
    expect(keyFor('http://elsewhere/v1', CONFIG)).toBeNull();
    expect(keyFor('http://llm.local/v1', { ...CONFIG, apiKey: null })).toBeNull();
    expect(keyFor('http://llm.local/v1', null)).toBeNull();
  });
});

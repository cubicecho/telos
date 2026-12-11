import { describe, expect, it } from 'vitest';
import { effortOptions, replayOptions } from '@/components/domain/ai/model-settings-fields';
import {
  fromConfigDraft,
  fromLayerDraft,
  groupSummary,
  groupsInError,
  remoteModel,
  toConfigDraft,
  toLayerDraft,
} from '../ai-config';

// Reasoning effort is a choice like tool discovery: the built-in default
// ("inherit" in the draft), or a level, with "off" a level of its own.

describe('reasoning effort in a layer draft', () => {
  it('reads null as inherit and keeps off as a value, both ways', () => {
    expect(toLayerDraft({ reasoningEffort: null }).reasoningEffort).toBe('inherit');
    expect(toLayerDraft({ reasoningEffort: 'off' }).reasoningEffort).toBe('off');
    expect(fromLayerDraft(toLayerDraft({ reasoningEffort: null })).reasoningEffort).toBeNull();
    expect(fromLayerDraft(toLayerDraft({ reasoningEffort: 'off' })).reasoningEffort).toBe('off');
    expect(fromLayerDraft(toLayerDraft({ reasoningEffort: 'high' })).reasoningEffort).toBe('high');
  });

  it('offers min-agent’s levels, and keeps one stored that is none of them', () => {
    const values = (inherited: string, current: string) =>
      effortOptions(inherited, current).map((option) => option.value);
    expect(values('', 'inherit')).toEqual([
      'inherit',
      'off',
      'none',
      'minimal',
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ]);
    expect(values('high', 'auto')).toContain('auto');
    expect(effortOptions('high', 'inherit')[0].label).toBe('Default (high)');
  });
});

describe('sending thinking back in a layer draft', () => {
  it('reads null as inherit and keeps a policy as a value, both ways', () => {
    expect(toLayerDraft({ reasoningReplay: null }).reasoningReplay).toBe('inherit');
    expect(fromLayerDraft(toLayerDraft({ reasoningReplay: null })).reasoningReplay).toBeNull();
    expect(fromLayerDraft(toLayerDraft({ reasoningReplay: 'none' })).reasoningReplay).toBe('none');
  });

  it('offers agent-core’s three policies, and names the one a blank falls to', () => {
    expect(replayOptions('').map((option) => option.value)).toEqual(['inherit', 'all', 'tool-loop', 'none']);
    expect(replayOptions('all')[0].label).toBe('Default (All turns)');
  });
});

describe('the AI config draft', () => {
  it('keeps the server list and tool switches in their three states, both ways', () => {
    const blank = toConfigDraft(null);
    expect(blank).toMatchObject({ mcpServerSlugs: null, toolsOff: null });
    expect(fromConfigDraft(blank)).toMatchObject({ mcpServerSlugs: null, toolsOff: null, model: null });
    const narrowed = { ...blank, mcpServerSlugs: [], toolsOff: ['move_todo'] };
    expect(fromConfigDraft(narrowed)).toMatchObject({ mcpServerSlugs: [], toolsOff: ['move_todo'] });
  });

  it('names a remote agent’s model only while the flag says so', () => {
    expect(remoteModel({ model: 'triage', remoteAgent: true })).toBe('triage');
    expect(remoteModel({ model: 'qwen3:14b', remoteAgent: false })).toBeNull();
    expect(remoteModel({ model: null, remoteAgent: null })).toBeNull();
  });
});

describe('what a folded group of the AI config says', () => {
  const blank = toConfigDraft(null);

  it('says Defaults while nothing in it is set', () => {
    for (const group of ['sampling', 'tools', 'requests'] as const) expect(groupSummary(blank, group)).toBe('Defaults');
  });

  it('names each setting that is not the default, zero among them', () => {
    expect(
      groupSummary({ ...blank, temperature: '0', reasoningEffort: 'off', reasoningReplay: 'tool-loop' }, 'sampling'),
    ).toBe('Temperature 0 · reasoning off · thinking sent back during tool calls');
    expect(groupSummary({ ...blank, mcpServerSlugs: [], toolsOff: [], toolDiscovery: 'on' }, 'tools')).toBe(
      'No MCP servers · Telos tools chosen · tool discovery on',
    );
    expect(groupSummary({ ...blank, requestTimeoutSeconds: '30', maxRetries: '1' }, 'requests')).toBe(
      '30s timeout · 1 retry',
    );
  });

  it('opens the groups holding a field in error, and only those', () => {
    const groups = groupsInError({
      temperature: { errors: ['Must be at most 2.'] },
      maxRetries: { errors: [] },
      baseUrl: { errors: ['Not a URL.'] },
    });
    expect([...groups]).toEqual(['sampling']);
  });
});

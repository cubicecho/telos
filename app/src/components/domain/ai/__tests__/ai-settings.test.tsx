import { MockedProvider } from '@apollo/client/testing';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  AiConfigDocument,
  AiStateDocument,
  ApiKeysDocument,
  InstanceRunLimitDocument,
  McpServersDocument,
  McpToolsDocument,
  SetAiEnabledDocument,
  SetInstanceAiEnabledDocument,
} from '@/lib/graphql';
import { AiSettings } from '../ai-settings';

function aiState(instance: boolean, account: boolean, { available = instance, admin = false } = {}) {
  return {
    request: { query: AiStateDocument },
    result: {
      data: {
        authConfig: { __typename: 'AuthConfig', ai: instance, aiAvailable: available },
        users: [{ __typename: 'User', id: 'u1', aiEnabled: account, isAdmin: admin }],
      },
    },
  };
}

const KEY = {
  __typename: 'ApiKey',
  id: 'k1',
  name: 'Claude Code',
  start: 'telos_ab',
  createdAt: '2026-09-01T10:00:00.000Z',
  lastRequest: null,
  expiresAt: null,
  toolsOff: [],
};

const keys = { request: { query: ApiKeysDocument }, result: { data: { apiKeys: [KEY] } } };
const servers = { request: { query: McpServersDocument }, result: { data: { mcpServers: [] } } };
const tools = { request: { query: McpToolsDocument }, result: { data: { mcpTools: [] } } };

// biome-ignore lint/suspicious/noExplicitAny: MockedProvider's mock array type
function settings(mocks: any[]) {
  render(
    <MockedProvider mocks={mocks}>
      <AiSettings />
    </MockedProvider>,
  );
}

const BUILT_IN = {
  __typename: 'ResolvedAiSettings',
  baseUrl: '',
  model: '',
  remoteAgent: false,
  temperature: 0.7,
  maxTokens: 0,
  contextLength: 0,
  maxToolIterations: 20,
  toolDiscovery: false,
  toolSelectModel: '',
  reasoningEffort: '',
  reasoningReplay: 'all',
  requestTimeoutSeconds: null,
  maxRetries: 0,
};

const config = {
  request: { query: AiConfigDocument },
  result: {
    data: {
      aiConfig: {
        __typename: 'AiConfig',
        id: 'u1',
        baseUrl: null,
        model: null,
        remoteAgent: null,
        temperature: null,
        maxTokens: null,
        contextLength: null,
        maxToolIterations: null,
        toolDiscovery: null,
        toolSelectModel: null,
        reasoningEffort: null,
        reasoningReplay: null,
        requestTimeoutSeconds: null,
        maxRetries: null,
        mcpServerSlugs: null,
        toolsOff: null,
        hasApiKey: false,
        resolved: BUILT_IN,
        builtIn: BUILT_IN,
      },
    },
  },
};

describe('AiSettings', () => {
  it('draws nothing at all when the instance has no AI', async () => {
    settings([aiState(false, false)]);
    // Give the query its answer before asserting absence.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText('AI')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('draws nothing for someone who is not an admin while the instance has AI switched off', async () => {
    settings([aiState(false, false, { available: true })]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('draws nothing for an admin either when the server offers no AI', async () => {
    settings([aiState(false, false, { available: false, admin: true })]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it("gives an admin the instance's switch, and only that, while it is off", async () => {
    settings([aiState(false, false, { available: true, admin: true })]);
    expect(await screen.findByRole('switch', { name: 'AI on this instance' })).not.toBeChecked();
    expect(screen.queryByRole('switch', { name: 'Use AI on this account' })).not.toBeInTheDocument();
  });

  it("turns the instance on and then offers the account's switch", async () => {
    const user = userEvent.setup();
    settings([
      aiState(false, false, { available: true, admin: true }),
      {
        request: { query: SetInstanceAiEnabledDocument, variables: { enabled: true } },
        result: { data: { setInstanceAiEnabled: { __typename: 'AuthConfig', ai: true, aiAvailable: true } } },
      },
      aiState(true, false, { admin: true }),
    ]);

    await user.click(await screen.findByRole('switch', { name: 'AI on this instance' }));

    expect(await screen.findByRole('switch', { name: 'Use AI on this account' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'AI on this instance' })).toBeChecked();
  });

  it('shows only the switch, and no keys, while the account has AI off', async () => {
    settings([aiState(true, false)]);
    expect(await screen.findByRole('switch', { name: 'Use AI on this account' })).not.toBeChecked();
    expect(screen.queryByText('API keys')).not.toBeInTheDocument();
  });

  it('turns AI on and then shows the AI config and the keys, leaving servers and prompts to their own tabs', async () => {
    const user = userEvent.setup();
    settings([
      aiState(true, false),
      {
        request: { query: SetAiEnabledDocument, variables: { enabled: true } },
        result: { data: { setAiEnabled: { __typename: 'User', id: 'u1', aiEnabled: true } } },
      },
      keys,
      config,
      servers,
      tools,
    ]);

    await user.click(await screen.findByRole('switch', { name: 'Use AI on this account' }));

    expect(await screen.findByText('API keys')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Claude Code')).toBeInTheDocument());
    expect(await screen.findByText('AI config')).toBeInTheDocument();
    expect(screen.queryByText(/^No servers yet\./)).not.toBeInTheDocument();
    // How many runs the instance works at once is an admin's.
    expect(screen.queryByText('Runs at once')).not.toBeInTheDocument();
  });

  it("gives an admin the instance's run limit", async () => {
    settings([
      aiState(true, true, { admin: true }),
      { request: { query: InstanceRunLimitDocument }, result: { data: { instanceRunLimit: 2 } } },
      keys,
      config,
      servers,
      tools,
    ]);
    expect(await screen.findByText('Runs at once')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '2' })).toHaveAttribute('aria-pressed', 'true');
  });
});

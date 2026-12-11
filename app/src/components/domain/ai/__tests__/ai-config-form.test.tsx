import { MockedProvider } from '@apollo/client/testing';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  AiConfigDocument,
  AiModelsDocument,
  McpServersDocument,
  McpToolsDocument,
  SetAiConfigApiKeyDocument,
  SetAiConfigDocument,
} from '@/lib/graphql';
import { AiConfigForm } from '../ai-config-form';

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

const BLANK = {
  __typename: 'AiConfig',
  id: 'u1',
  baseUrl: null as string | null,
  model: null as string | null,
  remoteAgent: null as boolean | null,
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
  mcpServerSlugs: null as string[] | null,
  toolsOff: null as string[] | null,
  hasApiKey: false,
  resolved: BUILT_IN,
  builtIn: BUILT_IN,
};

const read = (row: typeof BLANK) => ({
  request: { query: AiConfigDocument },
  result: { data: { aiConfig: row } },
});

/** A model as an endpoint lists it: an ordinary one unless it says more. */
function modelEntry(entry: {
  id: string;
  contextLength?: number;
  name?: string;
  description?: string;
  remoteAgent?: true;
}) {
  return { __typename: 'AiModel', contextLength: null, name: null, description: null, remoteAgent: false, ...entry };
}

/** ai-router's listing: one of its agents, with its card, beside a plain model. */
const ROUTER_URL = 'http://router.local/v1';
const routerModels = {
  request: { query: AiModelsDocument, variables: { baseUrl: ROUTER_URL, apiKey: null } },
  result: {
    data: {
      aiModels: [
        modelEntry({ id: 'qwen3:14b', contextLength: 8192 }),
        modelEntry({
          id: 'triage',
          name: 'Triage',
          description: 'Sorts new issues',
          contextLength: 32768,
          remoteAgent: true,
        }),
      ],
    },
  },
};

// One of each kind: a read and a write a run has by default, a write it does
// not, and a tool no run may have.
const TOOLS = [
  { name: 'todos', writes: false, forRuns: true, runDefault: true },
  { name: 'create_todo', writes: true, forRuns: true, runDefault: true },
  { name: 'move_todo', writes: true, forRuns: true, runDefault: false },
  { name: 'answer_todo', writes: true, forRuns: false, runDefault: false },
].map((tool) => ({ __typename: 'McpTool', description: `What ${tool.name} does.\nMore.`, ...tool }));

const tools = { request: { query: McpToolsDocument }, result: { data: { mcpTools: TOOLS } } };

const SERVER = {
  __typename: 'McpServer',
  id: 's1',
  slug: 'docs',
  name: 'Docs',
  url: 'http://localhost:8080/mcp',
  connectTimeoutMs: null,
  callTimeoutMs: null,
  idleTimeoutMs: null,
  hiddenTools: [],
  hooks: [],
  enabled: true,
  checkedAt: null,
  checkOk: null,
  checkError: null,
  tools: [],
  headerNames: [],
};

function servers(rows: unknown[]) {
  return { request: { query: McpServersDocument }, result: { data: { mcpServers: rows } } };
}

/** A save that answers with what was sent, for asserting on the values. */
function saving() {
  return vi.fn((variables: { values: Record<string, unknown> }) => ({
    data: { setAiConfig: { ...BLANK, ...variables.values } },
  }));
}

type User = ReturnType<typeof userEvent.setup>;

/** Opens one of the form's folded groups, once the form has loaded. */
async function openGroup(user: User, title: string) {
  await user.click(await screen.findByRole('button', { name: new RegExp(`^${title}`) }));
}

/** Opens the run tools dialog from the Tools group. */
async function openRunTools(user: User) {
  await openGroup(user, 'Tools');
  await user.click(await screen.findByRole('button', { name: 'Choose tools…' }));
  return screen.findByRole('dialog');
}

// biome-ignore lint/suspicious/noExplicitAny: MockedProvider's mock array type
function form(mocks: any[]) {
  render(
    <MockedProvider mocks={[servers([SERVER]), tools, ...mocks]}>
      <AiConfigForm />
    </MockedProvider>,
  );
}

describe('AiConfigForm', () => {
  it('shows what a blank falls to, and saves zero as a value and blank as null', async () => {
    const user = userEvent.setup();
    const values = {
      baseUrl: 'http://llm.local/v1',
      model: null,
      remoteAgent: null,
      temperature: 0,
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
    };
    const save = vi.fn(() => ({
      data: { setAiConfig: { ...BLANK, baseUrl: values.baseUrl, temperature: 0 } },
    }));
    form([read(BLANK), { request: { query: SetAiConfigDocument, variables: { values } }, result: save }]);

    await openGroup(user, 'Sampling and reasoning');
    await openGroup(user, 'Requests');
    const temperature = await screen.findByLabelText('Temperature');
    expect(temperature).toHaveAttribute('placeholder', '0.7');
    expect(screen.getByLabelText('Request timeout (seconds)')).toHaveAttribute('placeholder', 'No limit');
    expect(screen.getByText('No key')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Base URL'), 'http://llm.local/v1');
    await user.type(temperature, '0');
    await user.click(screen.getByRole('button', { name: 'Save AI config' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
  });

  it('refuses a temperature the runner would drop', async () => {
    const user = userEvent.setup();
    form([read(BLANK)]);

    await openGroup(user, 'Sampling and reasoning');
    await user.type(await screen.findByLabelText('Temperature'), '5');
    expect(await screen.findByText('Must be at most 2.')).toBeInTheDocument();
    // A group with an error in it does not fold it away.
    await user.click(screen.getByRole('button', { name: /^Sampling and reasoning/ }));
    expect(screen.getByLabelText('Temperature')).toBeInTheDocument();
  });

  it('says what each folded group holds, so folding hides nothing', async () => {
    form([
      read({
        ...BLANK,
        temperature: 0.3 as never,
        reasoningEffort: 'high' as never,
        mcpServerSlugs: ['docs'],
        maxRetries: 2 as never,
      }),
    ]);

    expect(await screen.findByRole('button', { name: /^Sampling and reasoning/ })).toHaveTextContent(
      'Temperature 0.3 · reasoning high',
    );
    expect(screen.getByRole('button', { name: /^Tools/ })).toHaveTextContent('1 MCP server');
    expect(screen.getByRole('button', { name: /^Requests/ })).toHaveTextContent('2 retries');
    expect(screen.queryByLabelText('Temperature')).not.toBeInTheDocument();
  });

  it('sets the key without ever reading it', async () => {
    const user = userEvent.setup();
    const setKey = vi.fn(() => ({
      data: { setAiConfigApiKey: { __typename: 'AiConfig', id: 'u1', hasApiKey: true } },
    }));
    form([
      read(BLANK),
      { request: { query: SetAiConfigApiKeyDocument, variables: { apiKey: 'sk-default' } }, result: setKey },
    ]);

    await user.click(await screen.findByRole('button', { name: 'Set key' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('API key'), 'sk-default');
    await user.click(within(dialog).getByRole('button', { name: 'Set key' }));

    await waitFor(() => expect(setKey).toHaveBeenCalled());
    expect(await screen.findByText('Key set')).toBeInTheDocument();
  });

  it('greys out what a remote model runs itself, and keeps its iteration cap', async () => {
    const user = userEvent.setup();
    form([read({ ...BLANK, baseUrl: ROUTER_URL, model: 'triage', remoteAgent: true }), routerModels]);

    // The models are asked for once the stored config is in, so the card comes a beat later.
    expect(await screen.findByText('Sorts new issues', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText(/^This model is a remote agent/)).toBeInTheDocument();
    await openGroup(user, 'Sampling and reasoning');
    await openGroup(user, 'Tools');
    for (const label of ['Temperature', 'Max tokens']) expect(screen.getByLabelText(label)).toBeDisabled();
    for (const label of ['Reasoning effort', 'Send thinking back', 'Tool discovery']) {
      expect(screen.getByRole('combobox', { name: label })).toBeDisabled();
    }
    expect(screen.getByRole('combobox', { name: 'Tool selection model' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByLabelText('Max tool iterations')).toBeEnabled();
    expect(screen.getByText(/For a remote agent, this limits only/)).toBeInTheDocument();
  });

  it('sets the flag from the model picked, and clears it with the model', async () => {
    const user = userEvent.setup();
    const saved: Array<Record<string, unknown>> = [];
    // The server answers with what was saved, which the form then holds.
    const save = vi.fn((variables: { values: Record<string, unknown> }) => {
      saved.push(variables.values);
      return { data: { setAiConfig: { ...BLANK, ...variables.values } } };
    });
    form([
      read({ ...BLANK, baseUrl: ROUTER_URL }),
      routerModels,
      { request: { query: SetAiConfigDocument }, variableMatcher: () => true, result: save, maxUsageCount: 3 },
    ]);
    expect(await screen.findByText('2 models at http://router.local/v1')).toBeInTheDocument();
    await openGroup(user, 'Sampling and reasoning');
    /** Picks a model and saves, once the save before it has landed. */
    const pickAndSave = async (option: RegExp) => {
      const before = saved.length;
      await user.click(screen.getByRole('combobox', { name: 'Model' }));
      await user.click(await screen.findByRole('option', { name: option }));
      await user.click(screen.getByRole('button', { name: 'Save AI config' }));
      await waitFor(() => expect(saved).toHaveLength(before + 1));
    };

    await pickAndSave(/triage/);
    expect(screen.getByLabelText('Temperature')).toBeDisabled();
    await pickAndSave(/qwen3:14b/);
    expect(screen.getByLabelText('Temperature')).toBeEnabled();
    await pickAndSave(/^None/);

    expect(saved.map(({ model, remoteAgent, contextLength }) => ({ model, remoteAgent, contextLength }))).toEqual([
      { model: 'triage', remoteAgent: true, contextLength: 32768 },
      // A typed length stays: only a remote agent's card states its own.
      { model: 'qwen3:14b', remoteAgent: false, contextLength: 32768 },
      { model: null, remoteAgent: null, contextLength: 32768 },
    ]);
  });

  it('lists the stored endpoint’s models, and saves a key typed beside it', async () => {
    const user = userEvent.setup();
    const stored = { ...BLANK, baseUrl: 'http://llm.local/v1' };
    const setKey = vi.fn(() => ({
      data: { setAiConfigApiKey: { __typename: 'AiConfig', id: 'u1', hasApiKey: true } },
    }));
    form([
      read(stored),
      {
        request: { query: AiModelsDocument, variables: { baseUrl: 'http://llm.local/v1', apiKey: null } },
        result: { data: { aiModels: [modelEntry({ id: 'qwen3:14b', contextLength: 40960 })] } },
      },
      {
        request: { query: SetAiConfigDocument },
        variableMatcher: () => true,
        result: { data: { setAiConfig: stored } },
      },
      { request: { query: SetAiConfigApiKeyDocument, variables: { apiKey: 'sk-inline' } }, result: setKey },
    ]);

    expect(await screen.findByText('1 model at http://llm.local/v1')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Model' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('API key'), 'sk-inline');
    await user.click(screen.getByRole('button', { name: 'Save AI config' }));

    await waitFor(() => expect(setKey).toHaveBeenCalled());
    expect(screen.getByLabelText('API key')).toHaveValue('');
  });

  it('narrows runs to the servers ticked, starting from the ones they reach now', async () => {
    const user = userEvent.setup();
    const memory = { ...SERVER, id: 's2', slug: 'memory', name: 'Memory' };
    const save = saving();
    render(
      <MockedProvider
        mocks={[
          read(BLANK),
          servers([SERVER, memory]),
          tools,
          { request: { query: SetAiConfigDocument }, variableMatcher: () => true, result: save },
        ]}
      >
        <AiConfigForm />
      </MockedProvider>,
    );

    await openGroup(user, 'Tools');
    await user.click(await screen.findByRole('checkbox', { name: 'Every server' }));
    expect(await screen.findByRole('checkbox', { name: 'Docs' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Memory' })).toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'Memory' }));
    await user.click(screen.getByRole('button', { name: 'Save AI config' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0]).toMatchObject({ values: { mcpServerSlugs: ['docs'] } });
  });

  it('shows a server the config names that is gone, and lets it be taken off the list', async () => {
    const user = userEvent.setup();
    const save = saving();
    form([
      read({ ...BLANK, mcpServerSlugs: ['docs', 'gone'] }),
      { request: { query: SetAiConfigDocument }, variableMatcher: () => true, result: save },
    ]);

    await openGroup(user, 'Tools');
    expect(await screen.findByText('“gone” no longer exists, so it is left out.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove gone' }));
    await user.click(screen.getByRole('button', { name: 'Save AI config' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0]).toMatchObject({ values: { mcpServerSlugs: ['docs'] } });
  });

  it('switches a run’s tools from the defaults, without offering one no run may have', async () => {
    const user = userEvent.setup();
    const save = saving();
    form([read(BLANK), { request: { query: SetAiConfigDocument }, variableMatcher: () => true, result: save }]);

    const dialog = await openRunTools(user);
    expect(screen.getByText('The defaults: runs read the board, add todos and leave notes.')).toBeInTheDocument();
    expect(await within(dialog).findByRole('switch', { name: 'todos' })).toBeChecked();
    expect(within(dialog).queryByRole('switch', { name: 'answer_todo' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Defaults' })).toBeDisabled();
    // Turning one on keeps the rest as the defaults had them.
    await user.click(within(dialog).getByRole('switch', { name: 'move_todo' }));
    expect(within(dialog).getByRole('switch', { name: 'move_todo' })).toBeChecked();
    await user.click(within(dialog).getByRole('switch', { name: 'create_todo' }));
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(await screen.findByText('2 of 3 tools on.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save AI config' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0]).toMatchObject({ values: { toolsOff: ['create_todo'] } });
  });

  it('goes back to the defaults, which follow the door', async () => {
    const user = userEvent.setup();
    const save = saving();
    form([
      read({ ...BLANK, toolsOff: [] }),
      { request: { query: SetAiConfigDocument }, variableMatcher: () => true, result: save },
    ]);

    const dialog = await openRunTools(user);
    expect(await within(dialog).findByRole('switch', { name: 'move_todo' })).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Defaults' }));
    expect(within(dialog).getByRole('switch', { name: 'move_todo' })).not.toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: 'Save AI config' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0]).toMatchObject({ values: { toolsOff: null } });
  });
});

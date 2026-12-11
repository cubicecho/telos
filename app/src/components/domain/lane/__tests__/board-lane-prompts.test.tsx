import { MockedProvider } from '@apollo/client/testing';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GraphQLError } from 'graphql';
import { describe, expect, it, vi } from 'vitest';
import { WorkState } from '@/__generated__/graphql';
import type { TodoSummary } from '@/components/domain/todo/types';
import {
  AiStateDocument,
  CancelRunDocument,
  CardMarksDocument,
  ProjectLaneAiDocument,
  RetryTodoDocument,
  RunTodoDocument,
} from '@/lib/graphql';
import { fullRun, run, runMock } from '../../ai/__tests__/run-fixtures';
import { Board } from '../board';

const LANES = [
  { __typename: 'Lane' as const, id: 'l1', name: 'Todo', position: 0, isDone: false },
  { __typename: 'Lane' as const, id: 'l2', name: 'Review', position: 1, isDone: false },
];

function aiState(instance: boolean, account: boolean) {
  return {
    request: { query: AiStateDocument },
    result: {
      data: {
        authConfig: { __typename: 'AuthConfig', ai: instance, aiAvailable: instance },
        users: [{ __typename: 'User', id: 'u1', aiEnabled: account, isAdmin: false }],
      },
    },
  };
}

function laneAi(id: string, promptId: string | null) {
  return {
    __typename: 'Lane',
    id,
    promptId,
    onSuccessLaneId: null,
    onFailureLaneId: null,
    archiveOnSuccess: false,
    wipLimit: 1,
    maxAttempts: 3,
  };
}

const CARD: TodoSummary = {
  id: 't1',
  title: 'Write it',
  notes: null,
  acceptance: null,
  aiIgnored: false,
  parentId: null,
  dueAt: null,
  completedAt: null,
  position: 0,
  splitAt: null,
  pieceCount: 0,
  donePieceCount: 0,
  isBlocked: false,
  blockedBy: [],
  dependencies: [],
  labels: [],
  lane: { id: 'l2', name: 'Review', position: 1, isDone: false },
};

const LIVE = new Map([
  [
    't1',
    {
      __typename: 'Run' as const,
      id: 'r1',
      todoId: 't1',
      laneId: 'l2',
      model: 'qwen3:14b',
      cancelRequestedAt: null,
    },
  ],
]);

function workTodo(
  state: WorkState,
  reason: string | null,
  { awaitsRun = false, runRequested = false, following = false } = {},
) {
  return new Map([
    [
      't1',
      {
        __typename: 'StationTodo' as const,
        todoId: 't1',
        state,
        reason,
        failures: 0,
        awaitsRun,
        runRequested,
        following,
      },
    ],
  ]);
}

const STUCK = workTodo(WorkState.HandedBack, 'It broke.');
const AWAITS_RUN = workTodo(WorkState.Parked, 'It waits to be run.', { awaitsRun: true });
const RUN_REQUESTED = workTodo(WorkState.Queued, null, { runRequested: true });
const FOLLOWING = workTodo(WorkState.Queued, null, { following: true });

/** The board asks for its cards' marks whatever AI is set to; these tests have none to show. */
const NO_MARKS = {
  request: { query: CardMarksDocument, variables: { projectId: 'p1' } },
  result: { data: { cardMarks: [] } },
  maxUsageCount: Number.POSITIVE_INFINITY,
};

const LANE_PROMPTS = {
  request: { query: ProjectLaneAiDocument, variables: { projectId: 'p1' } },
  result: {
    data: {
      lanes: [laneAi('l1', null), laneAi('l2', 'p1')],
      prompts: [{ __typename: 'Prompt', id: 'p1', name: 'Reviewer' }],
    },
  },
};

function board(
  // biome-ignore lint/suspicious/noExplicitAny: MockedProvider's mock array type
  mocks: any[],
  aiEnabled: boolean,
  {
    todos = [],
    live,
    stuck,
    waiting,
  }: { todos?: TodoSummary[]; live?: typeof LIVE; stuck?: typeof STUCK; waiting?: typeof STUCK } = {},
) {
  render(
    <MockedProvider mocks={[...mocks, NO_MARKS]}>
      <Board
        projectId="p1"
        aiEnabled={aiEnabled}
        lanes={LANES}
        todos={todos}
        live={live}
        stuck={stuck}
        waiting={waiting}
        nextPosition={todos.length}
      />
    </MockedProvider>,
  );
}

async function laneMenu(lane: string) {
  await userEvent.setup().click(screen.getByRole('button', { name: `${lane} lane actions` }));
  return screen.findByRole('menuitem', { name: 'Rename' });
}

describe('Board lane prompts', () => {
  it('offers no lane prompt settings while the instance has AI off', async () => {
    const laneAi = vi.fn();
    board(
      [
        aiState(false, false),
        { request: { query: ProjectLaneAiDocument, variables: { projectId: 'p1' } }, result: laneAi },
      ],
      true,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    await laneMenu('Review');
    expect(screen.queryByRole('menuitem', { name: 'Prompt…' })).not.toBeInTheDocument();
    expect(laneAi).not.toHaveBeenCalled();
  });

  it('offers none while the project has AI off, even with the account on', async () => {
    board([aiState(true, true)], false);
    await new Promise((resolve) => setTimeout(resolve, 20));

    await laneMenu('Review');
    expect(screen.queryByRole('menuitem', { name: 'Prompt…' })).not.toBeInTheDocument();
  });

  it('marks a lane’s prompt, and offers its settings, with AI on throughout', async () => {
    board([aiState(true, true), LANE_PROMPTS], true);

    expect(await screen.findByLabelText('Worked with the Reviewer prompt')).toBeInTheDocument();
    // Only the lane with a prompt is marked.
    expect(screen.getAllByLabelText(/^Worked with/)).toHaveLength(1);

    await laneMenu('Review');
    expect(screen.getByRole('menuitem', { name: 'Prompt…' })).toBeInTheDocument();
  });

  it('marks a card an agent is working, and watches it work', async () => {
    const user = userEvent.setup();
    board(
      [
        aiState(true, true),
        LANE_PROMPTS,
        runMock(fullRun('r1', 'running', { events: [{ kind: 'tool_call', name: 'read_file', text: '{}' }] })),
      ],
      true,
      { todos: [CARD], live: LIVE },
    );

    expect(await screen.findByText('Working · qwen3:14b')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Watch the agent work “Write it”' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('log', { name: 'Run log' })).toHaveTextContent('→ read_file({})');
  });

  it('marks nothing while the project has AI off', async () => {
    board([aiState(true, true)], false, { todos: [CARD], live: LIVE });
    expect(await screen.findByText('Write it')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText(/Working/)).not.toBeInTheDocument();
  });

  it('says why an agent stopped on a card, and sends it round again', async () => {
    const user = userEvent.setup();
    const retried = vi.fn(() => ({ data: { retryTodo: true } }));
    board(
      [
        aiState(true, true),
        LANE_PROMPTS,
        { request: { query: RetryTodoDocument, variables: { id: 't1' } }, result: retried },
      ],
      true,
      { todos: [CARD], live: new Map(), stuck: STUCK },
    );
    expect(await screen.findByText('It broke.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send “Write it” round again' }));
    await vi.waitFor(() => expect(retried).toHaveBeenCalled());
  });

  it('offers to run a card that waits to be asked, and asks', async () => {
    const user = userEvent.setup();
    const asked = vi.fn(() => ({ data: { runTodo: { __typename: 'Todo', id: 't1' } } }));
    board(
      [
        aiState(true, true),
        LANE_PROMPTS,
        { request: { query: RunTodoDocument, variables: { id: 't1' } }, result: asked },
      ],
      true,
      { todos: [CARD], live: new Map(), waiting: AWAITS_RUN },
    );
    expect(await screen.findByText('Waiting to be run')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Run “Write it” now' }));
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
  });

  it('says a card that was asked for waits on an agent, and does not offer to ask twice', async () => {
    board([aiState(true, true), LANE_PROMPTS], true, { todos: [CARD], live: new Map(), waiting: RUN_REQUESTED });
    expect(await screen.findByText('Waiting for an agent')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Run “Write it” now' })).not.toBeInTheDocument();
  });

  it('says a followed card waits on the next lane’s agent by itself', async () => {
    board([aiState(true, true), LANE_PROMPTS], true, { todos: [CARD], live: new Map(), waiting: FOLLOWING });
    expect(await screen.findByText('Following · waiting for an agent')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Run “Write it” now' })).not.toBeInTheDocument();
  });

  it('says why a card could not be run', async () => {
    const user = userEvent.setup();
    board(
      [
        aiState(true, true),
        LANE_PROMPTS,
        {
          request: { query: RunTodoDocument, variables: { id: 't1' } },
          result: { errors: [new GraphQLError('An agent is working it now.')] },
        },
      ],
      true,
      { todos: [CARD], live: new Map(), waiting: AWAITS_RUN },
    );
    await user.click(await screen.findByRole('button', { name: 'Run “Write it” now' }));
    expect(await screen.findByText('An agent is working it now.')).toBeInTheDocument();
  });

  it('offers no run while the project has AI off', async () => {
    board([aiState(true, true)], false, { todos: [CARD], live: new Map(), waiting: AWAITS_RUN });
    expect(await screen.findByText('Write it')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('button', { name: 'Run “Write it” now' })).not.toBeInTheDocument();
  });

  it('stops the agent from the watch dialog', async () => {
    const user = userEvent.setup();
    const cancelled = vi.fn(() => ({
      data: { cancelRun: run('r1', 'running', { cancelRequestedAt: '2026-09-24T10:00:30.000Z' }) },
    }));
    board(
      [
        aiState(true, true),
        LANE_PROMPTS,
        runMock(fullRun('r1', 'running')),
        { request: { query: CancelRunDocument, variables: { id: 'r1' } }, result: cancelled },
      ],
      true,
      { todos: [CARD], live: LIVE },
    );
    await user.click(await screen.findByRole('button', { name: 'Watch the agent work “Write it”' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('button', { name: 'Stop' }));
    await vi.waitFor(() => expect(cancelled).toHaveBeenCalled());
  });
});

import { MockedProvider, type MockedResponse } from '@apollo/client/testing';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { format } from 'date-fns';
import { describe, expect, it, vi } from 'vitest';
import {
  AiStateDocument,
  RunTodoDocument,
  TodoRecordDocument,
  TodoRunsDocument,
  UnsplitTodoDocument,
  UpdateTodoDocument,
} from '@/lib/graphql';
import { TodoFormDialog } from '../todo-form-dialog';
import type { TodoSummary } from '../types';

const TODO: TodoSummary = {
  id: 't1',
  title: 'Replace the tap',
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
  lane: null,
};

/**
 * The button that opens the due-date calendar. Found by its whole name, which is
 * the field's label and then its value, so a trigger that says only "Due" fails.
 */
function dueTrigger(value: string) {
  return screen.getByRole('button', { name: `Due ${value}` });
}

type Set = {
  title: string;
  notes: string | null;
  acceptance?: string | null;
  dueAt: string | null;
  aiIgnored?: boolean;
};

/** The mutation as the dialog sends it, paired with a plausible answer. */
function save({ acceptance = null, ...rest }: Set) {
  const set = { ...rest, acceptance };
  return {
    request: { query: UpdateTodoDocument, variables: { id: TODO.id, set } },
    result: { data: { updateTodo: { __typename: 'Todo', id: TODO.id, aiIgnored: false, ...set } } },
  };
}

/** What the server says about AI: the instance's switch and the account's. */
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

/** The todo's runs, which carry its project's AI switch. */
function todoRuns(aiEnabled: boolean) {
  return {
    request: { query: TodoRunsDocument, variables: { id: TODO.id } },
    result: {
      data: {
        todo: {
          __typename: 'Todo',
          id: TODO.id,
          project: { __typename: 'Project', id: 'p1', aiEnabled },
          runs: [],
          artifacts: [],
        },
      },
    },
  };
}

function open(todo: TodoSummary, mocks: MockedResponse[], onOpenChange = vi.fn(), ai = aiState(false, false)) {
  render(
    <MockedProvider mocks={[ai, ...mocks]}>
      <TodoFormDialog open onOpenChange={onOpenChange} todo={todo} />
    </MockedProvider>,
  );
  return onOpenChange;
}

describe('TodoFormDialog', () => {
  it('says how far a split todo has got, and unsplits it', async () => {
    const user = userEvent.setup();
    const unsplit = {
      request: { query: UnsplitTodoDocument, variables: { id: TODO.id } },
      result: vi.fn(() => ({
        data: { unsplitTodo: { __typename: 'Todo', id: TODO.id, splitAt: null, pieceCount: 2, donePieceCount: 1 } },
      })),
    };
    open({ ...TODO, splitAt: '2026-10-01T00:00:00Z', pieceCount: 2, donePieceCount: 1 }, [unsplit]);

    expect(screen.getByText(/1 of 2 done/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unsplit' }));
    await waitFor(() => expect(unsplit.result).toHaveBeenCalled());
  });

  it('says nothing about pieces for a todo that was not split', () => {
    open(TODO, []);
    expect(screen.queryByRole('button', { name: 'Unsplit' })).toBeNull();
  });

  it('opens showing what is stored, not a blank form', () => {
    open({ ...TODO, notes: 'The washer is perished.', dueAt: new Date(2026, 11, 1, 9).toISOString() }, []);

    expect(screen.getByLabelText('Title')).toHaveValue('Replace the tap');
    expect(screen.getByLabelText('Description')).toHaveValue('The washer is perished.');
    // The local day, as the badge on the row shows it.
    expect(dueTrigger('December 1st, 2026')).toBeInTheDocument();
  });

  it('saves the title, the notes and the due date together, and closes', async () => {
    const user = userEvent.setup();
    // The calendar opens on this month when there is no date yet. What goes
    // over the wire is the picked day's *local* midnight — a different instant
    // in Lisbon — so the expectation is built here rather than hand-written.
    const now = new Date();
    const picked = new Date(now.getFullYear(), now.getMonth(), 15);
    const mock = save({
      title: 'Replace the kitchen tap',
      notes: 'Bring the big wrench.',
      dueAt: picked.toISOString(),
    });
    const onOpenChange = open(TODO, [mock]);

    await user.clear(screen.getByLabelText('Title'));
    await user.type(screen.getByLabelText('Title'), 'Replace the kitchen tap');
    await user.type(screen.getByLabelText('Description'), 'Bring the big wrench.');
    await user.click(dueTrigger('No due date'));
    await user.click(await screen.findByRole('button', { name: new RegExp(format(picked, 'MMMM do, yyyy')) }));
    expect(dueTrigger(format(picked, 'PPP'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('sends null rather than an empty string for notes nobody wrote', async () => {
    const user = userEvent.setup();
    // `notes: ''` and `notes: null` would be two stored states for one fact,
    // which is exactly what the nullable column exists to prevent.
    const onOpenChange = open({ ...TODO, notes: '   ' }, [save({ title: TODO.title, notes: null, dueAt: null })]);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('clears a due date to null rather than to the epoch', async () => {
    const user = userEvent.setup();
    const onOpenChange = open({ ...TODO, dueAt: new Date(2026, 11, 1, 9).toISOString() }, [
      save({ title: TODO.title, notes: null, dueAt: null }),
    ]);

    await user.click(dueTrigger('December 1st, 2026'));
    await user.click(await screen.findByRole('button', { name: /clear/i }));
    expect(dueTrigger('No due date')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('refuses to save a title trimmed away to nothing', async () => {
    const user = userEvent.setup();
    const onOpenChange = open(TODO, []);

    await user.clear(screen.getByLabelText('Title'));

    // Disabled, and saying why at the field: there is no todo to be had, and
    // an empty title is not a thing the server should be asked about.
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByLabelText('Title')).toHaveAccessibleDescription('A todo needs a title.');
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('stays open and says why when the save is refused', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <MockedProvider
        mocks={[
          {
            request: {
              query: UpdateTodoDocument,
              variables: { id: TODO.id, set: { title: TODO.title, notes: null, dueAt: null, acceptance: null } },
            },
            result: { errors: [{ message: 'That todo is not yours.' }] },
          },
          aiState(false, false),
        ]}
      >
        <TodoFormDialog open onOpenChange={onOpenChange} todo={TODO} />
      </MockedProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('That todo is not yours.')).toBeInTheDocument();
    // Closing on a failure would throw away what was typed and imply it saved.
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it('saves acceptance criteria, and null when they are blank', async () => {
    const user = userEvent.setup();
    const onOpenChange = open(TODO, [
      save({ title: TODO.title, notes: null, dueAt: null, acceptance: 'The tap no longer drips.' }),
    ]);

    await user.type(screen.getByLabelText('Acceptance criteria'), 'The tap no longer drips.');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('shows a GitHub todo’s title and description without sending them', async () => {
    const user = userEvent.setup();
    const pulled = { ...TODO, notes: 'The body on GitHub  ', githubItemId: 'PVTI_1' };
    const saved = vi.fn(() => ({
      data: { updateTodo: { __typename: 'Todo', id: TODO.id, aiIgnored: false, dueAt: null, acceptance: 'Dry' } },
    }));
    const onOpenChange = open(pulled, [
      {
        request: { query: UpdateTodoDocument, variables: { id: TODO.id, set: { acceptance: 'Dry', dueAt: null } } },
        result: saved,
      },
    ]);

    expect(screen.getByLabelText('Title')).toBeDisabled();
    expect(screen.getByLabelText('Description')).toBeDisabled();
    await user.type(screen.getByLabelText('Acceptance criteria'), 'Dry');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(saved).toHaveBeenCalled();
  });

  it('shows nothing of AI, and sends no AI flag, while the account has it off', async () => {
    const user = userEvent.setup();
    // `aiIgnored` absent from `set`: a mock with it would not match.
    const onOpenChange = open(
      TODO,
      [save({ title: TODO.title, notes: null, dueAt: null })],
      vi.fn(),
      aiState(true, false),
    );

    await waitFor(() => expect(screen.queryByLabelText('AI ignores this')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('lets a person tell AI to leave a todo alone once AI is on', async () => {
    const user = userEvent.setup();
    const onOpenChange = open(
      TODO,
      [todoRuns(true), save({ title: TODO.title, notes: null, dueAt: null, aiIgnored: true })],
      vi.fn(),
      aiState(true, true),
    );

    await user.click(await screen.findByLabelText('AI ignores this'));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('hides "AI ignores this" while the project has AI off, and keeps what it held', async () => {
    const user = userEvent.setup();
    // Sent as stored: a mock with `aiIgnored: false` would not match.
    const onOpenChange = open(
      { ...TODO, aiIgnored: true },
      [todoRuns(false), save({ title: TODO.title, notes: null, dueAt: null, aiIgnored: true })],
      vi.fn(),
      aiState(true, true),
    );

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByLabelText('AI ignores this')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
  it('shows the Runs tab only when the project has AI on as well as the account', async () => {
    const first = render(
      <MockedProvider mocks={[aiState(true, true), todoRuns(false)]}>
        <TodoFormDialog open onOpenChange={vi.fn()} todo={TODO} />
      </MockedProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('tab', { name: 'Runs' })).not.toBeInTheDocument();
    first.unmount();

    render(
      <MockedProvider mocks={[aiState(true, true), todoRuns(true), todoRuns(true)]}>
        <TodoFormDialog open onOpenChange={vi.fn()} todo={TODO} />
      </MockedProvider>,
    );
    expect(await screen.findByRole('tab', { name: 'Runs' })).toBeInTheDocument();
  });

  it('asks for the todo to be run now from the Runs tab, when it stands in a lane', async () => {
    const user = userEvent.setup();
    const todoRuns = {
      request: { query: TodoRunsDocument, variables: { id: TODO.id } },
      result: {
        data: {
          todo: {
            __typename: 'Todo',
            id: TODO.id,
            project: { __typename: 'Project', id: 'p1', aiEnabled: true },
            runs: [],
            artifacts: [],
          },
        },
      },
    };
    const asked = vi.fn(() => ({ data: { runTodo: { __typename: 'Todo', id: TODO.id } } }));
    const runTodo = { request: { query: RunTodoDocument, variables: { id: TODO.id } }, result: asked };
    const standing = { ...TODO, lane: { id: 'l1', name: 'To do', position: 0, isDone: false } };

    const first = render(
      <MockedProvider mocks={[aiState(true, true), todoRuns, todoRuns]}>
        <TodoFormDialog open onOpenChange={vi.fn()} todo={TODO} initialTab="runs" />
      </MockedProvider>,
    );
    // In no lane, no agent could take it, so there is nothing to ask.
    expect(await screen.findByText('No agent has worked this todo yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Run “Replace the tap” now' })).not.toBeInTheDocument();
    first.unmount();

    render(
      <MockedProvider mocks={[aiState(true, true), todoRuns, todoRuns, todoRuns, runTodo]}>
        <TodoFormDialog open onOpenChange={vi.fn()} todo={standing} initialTab="runs" />
      </MockedProvider>,
    );
    await user.click(await screen.findByRole('button', { name: 'Run “Replace the tap” now' }));
    await waitFor(() => expect(asked).toHaveBeenCalled());
    expect(await screen.findByText('Asked. An agent takes it when its lane has room.')).toBeInTheDocument();
  });

  it('opens the thread at a note an agent left, from its artifact', async () => {
    const user = userEvent.setup();
    const todoRuns = {
      request: { query: TodoRunsDocument, variables: { id: TODO.id } },
      result: {
        data: {
          todo: {
            __typename: 'Todo',
            id: TODO.id,
            project: { __typename: 'Project', id: 'p1', aiEnabled: true },
            runs: [],
            artifacts: [
              {
                __typename: 'Artifact',
                id: 'x1',
                todoId: 't1',
                todoTitle: null,
                location: 'telos:note/n1',
                source: 'detected',
                action: 'created',
                serverSlug: 'telos',
                tool: 'add_todo_note',
                title: 'Findings',
                description: null,
                mediaType: 'text/markdown',
                sizeBytes: 8,
                createdAt: '2026-09-24T10:00:00.000Z',
              },
            ],
          },
        },
      },
    };
    const note = (id: string, body: string) => ({
      __typename: 'TodoNote',
      id,
      kind: 'note',
      body,
      actorKind: 'agent',
      runId: null,
      createdAt: '2026-09-24T10:00:00.000Z',
      editedAt: null,
    });
    const record = {
      request: { query: TodoRecordDocument, variables: { id: TODO.id } },
      result: {
        data: {
          todo: {
            __typename: 'Todo',
            id: TODO.id,
            thread: [note('n0', 'Starting.'), note('n1', 'Findings')],
            history: [],
            project: { __typename: 'Project', id: 'p1', aiEnabled: true, lanes: [] },
          },
        },
      },
    };
    render(
      <MockedProvider mocks={[aiState(true, true), aiState(true, true), todoRuns, todoRuns, record]}>
        <TodoFormDialog open onOpenChange={vi.fn()} todo={TODO} initialTab="runs" />
      </MockedProvider>,
    );

    await user.click(await screen.findByRole('link', { name: /^Findings/ }));

    expect(screen.getByRole('tab', { name: 'Thread' })).toHaveAttribute('aria-selected', 'true');
    const thread = await screen.findByRole('list');
    await within(thread).findByText('Starting.');
    const marked = within(thread)
      .getAllByRole('listitem')
      .filter((item) => item.getAttribute('aria-current') === 'true');
    expect(marked.map((item) => item.textContent)).toEqual([expect.stringContaining('Findings')]);
  });
});

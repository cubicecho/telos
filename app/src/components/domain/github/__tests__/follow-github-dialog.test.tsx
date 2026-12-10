import { MockedProvider } from '@apollo/client/testing';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  FollowGithubProjectDocument,
  GithubConnectionDocument,
  GithubFieldsDocument,
  GithubProjectsDocument,
  ProjectsDocument,
} from '@/lib/graphql';
import { defaultDoneOptionId, defaultFieldId, FollowGithubDialog } from '../follow-github-dialog';

// Following a GitHub project: which one, which field makes the lanes, which option is done.

const push = vi.fn();
vi.mock('expo-router', () => ({
  useRouter: () => ({ push }),
  Link: ({ children }: { children: unknown }) => children,
}));

const option = (id: string, name: string) => ({ __typename: 'GithubOptionChoice' as const, id, name });
const STATUS = {
  __typename: 'GithubFieldChoice' as const,
  id: 'F_status',
  name: 'Status',
  options: [option('todo', 'Todo'), option('doing', 'In progress'), option('done', 'Done')],
};
const PRIORITY = {
  __typename: 'GithubFieldChoice' as const,
  id: 'F_priority',
  name: 'Priority',
  options: [option('high', 'High'), option('low', 'Low')],
};

const project = (id: string, title: string, followedBy: string | null = null) => ({
  __typename: 'GithubProjectChoice',
  id,
  title,
  number: 1,
  url: `https://github.com/users/octo/projects/${id}`,
  owner: 'octo',
  closed: false,
  followedBy,
});

const CONNECTED = {
  request: { query: GithubConnectionDocument },
  result: {
    data: {
      githubConnection: {
        __typename: 'GithubConnection',
        login: 'octo',
        scopes: ['project'],
        seesPrivateRepos: false,
        connectedAt: '2026-12-01T10:00:00.000Z',
      },
    },
  },
};

// biome-ignore lint/suspicious/noExplicitAny: MockedProvider's mock array type
function show(mocks: any[]) {
  render(
    <MockedProvider mocks={mocks}>
      <FollowGithubDialog open onOpenChange={() => {}} />
    </MockedProvider>,
  );
}

describe('the defaults', () => {
  it('makes lanes of Status, else the first field', () => {
    expect(defaultFieldId([PRIORITY, STATUS])).toBe('F_status');
    expect(defaultFieldId([PRIORITY])).toBe('F_priority');
    expect(defaultFieldId([])).toBe('');
  });

  it('takes Done as done, else the last option', () => {
    expect(defaultDoneOptionId(STATUS)).toBe('done');
    expect(defaultDoneOptionId(PRIORITY)).toBe('low');
    expect(defaultDoneOptionId(undefined)).toBe('');
  });
});

describe('FollowGithubDialog', () => {
  it('sends someone who has not connected GitHub to Settings', async () => {
    show([{ request: { query: GithubConnectionDocument }, result: { data: { githubConnection: null } } }]);
    expect(await screen.findByText('Connect GitHub first')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Follow' })).toBeNull();
  });

  it('follows the project picked, with Status for lanes and Done as done, and opens it', async () => {
    const followed = vi.fn(() => ({
      data: {
        followGithubProject: { __typename: 'Project', id: 'p9', name: 'Roadmap', todoCount: 3, openTodoCount: 2 },
      },
    }));
    show([
      CONNECTED,
      {
        request: { query: GithubProjectsDocument },
        result: { data: { githubProjects: [project('P_road', 'Roadmap'), project('P_old', 'Old board', 'p1')] } },
      },
      {
        request: { query: GithubFieldsDocument, variables: { githubProjectId: 'P_road' } },
        result: { data: { githubFields: [PRIORITY, STATUS] } },
      },
      {
        request: {
          query: FollowGithubProjectDocument,
          variables: { githubProjectId: 'P_road', fieldId: 'F_status', doneOptionId: 'done' },
        },
        result: followed,
      },
      { request: { query: ProjectsDocument }, result: { data: { projects: [] } } },
    ]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('combobox', { name: 'GitHub project' }));
    expect(screen.queryByRole('option', { name: /Old board/ })).toBeNull();
    await user.click(screen.getByRole('option', { name: /Roadmap/ }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Lanes from' })).toHaveTextContent('Status'));
    expect(screen.getByRole('combobox', { name: 'Done lane' })).toHaveTextContent('Done');
    await user.click(screen.getByRole('button', { name: 'Follow' }));
    await waitFor(() => expect(followed).toHaveBeenCalled());
    await waitFor(() => expect(push).toHaveBeenCalledWith('/projects/p9'));
  });
});

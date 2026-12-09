import { MockedProvider } from '@apollo/client/testing';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GraphQLError } from 'graphql';
import { describe, expect, it, vi } from 'vitest';
import { GithubConnectionDocument, RemoveGithubConnectionDocument, SetGithubTokenDocument } from '@/lib/graphql';
import { GithubSettings } from '../github-settings';

// Settings' GitHub card: connecting with a token, what a kept one can see, and disconnecting.

function connection(scopes: string[]) {
  return {
    __typename: 'GithubConnection',
    login: 'octo',
    scopes,
    seesPrivateRepos: scopes.includes('repo'),
    connectedAt: '2026-12-01T10:00:00.000Z',
  };
}

function connectionResult(value: ReturnType<typeof connection> | null) {
  return { request: { query: GithubConnectionDocument }, result: { data: { githubConnection: value } } };
}

// biome-ignore lint/suspicious/noExplicitAny: MockedProvider's mock array type
function show(mocks: any[]) {
  render(
    <MockedProvider mocks={mocks}>
      <GithubSettings />
    </MockedProvider>,
  );
}

describe('GithubSettings', () => {
  it('asks for a token while there is none', async () => {
    show([connectionResult(null)]);
    expect(await screen.findByLabelText('Personal access token (classic)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
  });

  it('connects with the token pasted', async () => {
    const saved = vi.fn(() => ({ data: { setGithubToken: connection(['project', 'repo']) } }));
    show([
      connectionResult(null),
      { request: { query: SetGithubTokenDocument, variables: { token: 'ghp_abc' } }, result: saved },
      connectionResult(connection(['project', 'repo'])),
    ]);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Personal access token (classic)'), ' ghp_abc ');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(await screen.findByText('Connected as octo')).toBeTruthy();
  });

  it('says why GitHub refused the token', async () => {
    show([
      connectionResult(null),
      {
        request: { query: SetGithubTokenDocument, variables: { token: 'ghp_bad' } },
        result: { errors: [new GraphQLError('The token needs the project scope.')] },
      },
    ]);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Personal access token (classic)'), 'ghp_bad');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText('The token needs the project scope.')).toBeTruthy();
  });

  it('warns that private repositories are hidden without the repo scope', async () => {
    show([connectionResult(connection(['project']))]);
    expect(await screen.findByText('Connected as octo')).toBeTruthy();
    expect(screen.getByText('Private repositories are hidden')).toBeTruthy();
    expect(screen.getByLabelText('Replace the token')).toBeTruthy();
  });

  it('disconnects once asked to confirm', async () => {
    const removed = vi.fn(() => ({ data: { removeGithubConnection: true } }));
    show([
      connectionResult(connection(['project', 'repo'])),
      { request: { query: RemoveGithubConnectionDocument }, result: removed },
      connectionResult(null),
    ]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Disconnect' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(removed).toHaveBeenCalled());
    expect(await screen.findByLabelText('Personal access token (classic)')).toBeTruthy();
  });
});

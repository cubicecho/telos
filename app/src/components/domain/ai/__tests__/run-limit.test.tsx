import { MockedProvider } from '@apollo/client/testing';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { InstanceRunLimitDocument, SetInstanceRunLimitDocument } from '@/lib/graphql';
import { RunLimit } from '../run-limit';

function limit(value: number) {
  return { request: { query: InstanceRunLimitDocument }, result: { data: { instanceRunLimit: value } } };
}

describe('RunLimit', () => {
  it('shows how many runs work at once, and changes it', async () => {
    const user = userEvent.setup();
    const set = vi.fn(() => ({ data: { setInstanceRunLimit: 4 } }));
    render(
      <MockedProvider
        mocks={[limit(2), { request: { query: SetInstanceRunLimitDocument, variables: { limit: 4 } }, result: set }]}
      >
        <RunLimit />
      </MockedProvider>,
    );

    const select = await screen.findByRole('combobox', { name: 'Runs at once' });
    await vi.waitFor(() => expect(select).toHaveTextContent('2'));
    await user.click(select);
    await user.click(await screen.findByRole('option', { name: '4' }));
    await vi.waitFor(() => expect(set).toHaveBeenCalled());
    await vi.waitFor(() => expect(screen.getByRole('combobox', { name: 'Runs at once' })).toHaveTextContent('4'));
  });

  it('shows a number set elsewhere as itself', async () => {
    render(
      <MockedProvider mocks={[limit(12)]}>
        <RunLimit />
      </MockedProvider>,
    );
    const select = await screen.findByRole('combobox', { name: 'Runs at once' });
    await vi.waitFor(() => expect(select).toHaveTextContent('12'));
  });
});

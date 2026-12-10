import { MockedProvider } from '@apollo/client/testing';
import { fireEvent, render, screen } from '@testing-library/react';
import { Linking } from 'react-native';
import { describe, expect, it, vi } from 'vitest';
import type { TodoSummary } from '@/components/domain/todo/types';
import { AiStateDocument, CardMarksDocument } from '@/lib/graphql';
import { Board } from '../board';

// A followed project's board is GitHub's for now: it offers nothing that would change it, and its
// cards open on GitHub.

const LANES = [
  { __typename: 'Lane' as const, id: 'l1', name: 'Todo', position: 0, isDone: false },
  { __typename: 'Lane' as const, id: 'l2', name: 'Done', position: 1, isDone: true },
];

const AI_OFF = {
  request: { query: AiStateDocument },
  result: {
    data: {
      authConfig: { __typename: 'AuthConfig', ai: false, aiAvailable: false },
      users: [{ __typename: 'User', id: 'u1', aiEnabled: false, isAdmin: false }],
    },
  },
};

const NO_MARKS = {
  request: { query: CardMarksDocument, variables: { projectId: 'p1' } },
  result: { data: { cardMarks: [] } },
  maxUsageCount: Number.POSITIVE_INFINITY,
};

const CARD: TodoSummary = {
  id: 't1',
  title: 'Fix the login',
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
  lane: { id: 'l1', name: 'Todo', position: 0, isDone: false },
  githubUrl: 'https://github.com/octo/app/issues/7',
};

function show(followsGithub: boolean) {
  render(
    <MockedProvider mocks={[AI_OFF, NO_MARKS]}>
      <Board projectId="p1" lanes={LANES} todos={[CARD]} nextPosition={1} followsGithub={followsGithub} />
    </MockedProvider>,
  );
}

describe('the board of a project that follows GitHub', () => {
  it('offers no lane menu, no new lane, no new todo and no lane picker', () => {
    show(true);
    expect(screen.queryByRole('button', { name: 'Todo lane actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New todo in Done' })).toBeNull();
    expect(screen.queryByRole('button', { name: /new lane|add lane/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /move .*to|lane for/i })).toBeNull();
    expect(screen.getByText('Nothing here on GitHub.')).toBeTruthy();
  });

  it('links each card to its item on GitHub', () => {
    show(true);
    const open = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    fireEvent.click(screen.getByRole('link', { name: 'Open “Fix the login” on GitHub' }));
    expect(open).toHaveBeenCalledWith('https://github.com/octo/app/issues/7');
  });

  it('leaves a board of telos’s own as it was', () => {
    show(false);
    expect(screen.getByRole('button', { name: 'Todo lane actions' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New todo in Done' })).toBeTruthy();
  });
});

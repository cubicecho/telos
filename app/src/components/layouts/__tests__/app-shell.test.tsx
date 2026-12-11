import { MockedProvider } from '@apollo/client/testing';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectsDocument } from '@/lib/graphql';
import { AppShell } from '../app-shell';

// The frame around every page: a sidebar that folds to a rail of icons and
// remembers it, and on a phone a bar with the same places instead. Both are in
// the page at once; which one shows is a media query, so here both are found.

const state = vi.hoisted(() => ({ pathname: '/settings', ai: { on: true } }));

vi.mock('expo-router', () => ({
  Link: ({ children }: { children: unknown }) => children,
  usePathname: () => state.pathname,
}));
vi.mock('@/lib/ai', () => ({ useAi: () => state.ai }));
vi.mock('@/components/domain/ai/ai-status', () => ({ useHandedBackCount: () => 2 }));
vi.mock('@/components/domain/todo/todo-search', () => ({
  SEARCH_CHORD: 'mod+k',
  TodoSearch: () => null,
  useSearchShortcut: () => undefined,
}));
vi.mock('@/components/domain/project/project-form-dialog', () => ({ ProjectFormDialog: () => null }));

// The test DOM has no storage of its own, so the shell gets one that lives for the test.
const stored = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
  clear: () => stored.clear(),
});

const projects = {
  request: { query: ProjectsDocument },
  result: { data: { projects: [] } },
};

function shell() {
  render(
    <MockedProvider mocks={[projects]}>
      <AppShell contentSlot={null} />
    </MockedProvider>,
  );
}

describe('AppShell', () => {
  beforeEach(() => {
    window.localStorage.clear();
    state.ai = { on: true };
  });

  it('folds the sidebar to icons, and keeps it folded next time', async () => {
    const user = userEvent.setup();
    shell();
    const rail = screen.getByRole('complementary', { name: 'Telos' });

    expect(within(rail).getByRole('button', { name: 'New project' })).toHaveTextContent('New project');
    await user.click(within(rail).getByRole('button', { name: 'Collapse sidebar' }));
    expect(within(rail).getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute('aria-expanded', 'false');
    expect(within(rail).getByRole('button', { name: 'New project' })).not.toHaveTextContent('New project');
    expect(window.localStorage.getItem('telos.sidebar-collapsed')).toBe('true');
  });

  it('opens folded when it was left folded', () => {
    window.localStorage.setItem('telos.sidebar-collapsed', 'true');
    shell();
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
  });

  it('gives a phone a bar with the same places, the one on screen marked', () => {
    shell();
    const bar = screen.getByRole('navigation', { name: 'Main' });
    const places = within(bar).getAllByRole('link');
    expect(places.map((link) => link.getAttribute('aria-label') ?? link.textContent)).toEqual([
      expect.stringMatching(/^All projects/),
      expect.stringMatching(/^Agents/),
      expect.stringMatching(/^Activity/),
      expect.stringMatching(/^Settings/),
    ]);
    expect(within(bar).getByRole('link', { name: /^Settings/ })).toHaveAttribute('aria-current', 'page');
    const banner = screen.getByRole('banner');
    for (const name of ['Search todos', 'New project', 'Sign out']) {
      expect(within(banner).getByRole('button', { name })).toBeInTheDocument();
    }
  });

  it('leaves Agents and Activity out while AI is off', () => {
    state.ai = { on: false };
    shell();
    const bar = screen.getByRole('navigation', { name: 'Main' });
    expect(within(bar).queryByRole('link', { name: /^Agents/ })).not.toBeInTheDocument();
    expect(within(bar).getAllByRole('link')).toHaveLength(2);
  });
});

import { useCallback, useState } from 'react';
import { Platform } from 'react-native';

// Whether the sidebar is folded to a rail of icons. A choice about this screen,
// like the theme, so it is kept on the device and not on the account.
const KEY = 'telos.sidebar-collapsed';

function stored(): boolean {
  if (Platform.OS !== 'web') return false;
  try {
    return window.localStorage.getItem(KEY) === 'true';
  } catch {
    // Storage can be off (private windows, blocked cookies): the sidebar opens.
    return false;
  }
}

/**
 * The sidebar's folded state and the setter that remembers it.
 *
 * @returns The state, and the function that changes and keeps it.
 */
export function useSidebarCollapsed(): readonly [boolean, (collapsed: boolean) => void] {
  const [collapsed, setCollapsed] = useState(stored);
  const change = useCallback((next: boolean) => {
    setCollapsed(next);
    if (Platform.OS !== 'web') return;
    try {
      window.localStorage.setItem(KEY, String(next));
    } catch {
      // Not kept, but still folded for this visit.
    }
  }, []);
  return [collapsed, change] as const;
}

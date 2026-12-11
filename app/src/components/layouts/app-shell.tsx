import { Link } from 'expo-router';
import { useCallback, useState } from 'react';
import { LogOut } from '@/components/app-icons';
import { ProjectFormDialog } from '@/components/domain/project/project-form-dialog';
import { TodoSearch, useSearchShortcut } from '@/components/domain/todo/todo-search';
import { AppBarItem } from '@/components/sidebar';
import { SidebarLayout } from '@/components/split-layout';
import { Button } from '@/components/ui/button';
import { Plus, Search } from '@/components/ui/icons';
import { clearToken } from '@/lib/auth';
import { useSidebarCollapsed } from '@/lib/sidebar-collapsed';
import type { SlotNode } from '@/lib/utils';
import { usePlaces } from './places';
import { Sidebar } from './sidebar';

/**
 * The frame around every signed-in page: the sidebar from `md` up, which folds
 * to a rail of icons, and under it a bar over the page with the same places
 * and actions, since a phone has no room for the rail.
 */
export function AppShell({ contentSlot }: { contentSlot: SlotNode }) {
  const places = usePlaces();
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const [creating, setCreating] = useState(false);
  const [searching, setSearching] = useState(false);
  useSearchShortcut(useCallback(() => setSearching(true), []));

  function signOut() {
    clearToken();
    window.location.replace('/login');
  }

  return (
    <>
      <SidebarLayout
        className="h-full flex-1 bg-background"
        sidebarPosition="start"
        sidebarWidth="auto"
        divider="none"
        sidebarHideBelow="md"
        sidebarSlot={
          <Sidebar
            places={places}
            collapsed={collapsed}
            onCollapsedChange={setCollapsed}
            onCreate={() => setCreating(true)}
            onSearch={() => setSearching(true)}
            onSignOut={signOut}
          />
        }
        brandSlot={
          <Link href="/" className="px-1 font-semibold text-foreground text-lg tracking-tight no-underline">
            Telos
          </Link>
        }
        navLabel="Main"
        navSlot={places.map((place) => (
          <Link key={place.href} href={place.href} asChild>
            <AppBarItem label={place.label} iconSlot={place.iconSlot} count={place.count} active={place.active} />
          </Link>
        ))}
        actionSlot={
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Search todos"
              onPress={() => setSearching(true)}
              iconSlot={<Search className="h-4 w-4" />}
            />
            <Button
              size="icon-sm"
              aria-label="New project"
              onPress={() => setCreating(true)}
              iconSlot={<Plus className="h-4 w-4" />}
            />
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Sign out"
              onPress={signOut}
              iconSlot={<LogOut className="h-4 w-4" />}
            />
          </>
        }
        contentSlot={contentSlot}
      />
      <ProjectFormDialog open={creating} onOpenChange={setCreating} />
      <TodoSearch open={searching} onOpenChange={setSearching} />
    </>
  );
}

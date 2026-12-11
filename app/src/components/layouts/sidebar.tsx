import { useQuery } from '@apollo/client';
import { Link, usePathname } from 'expo-router';
import { Platform, Text, View } from 'react-native';
import { LogOut } from '@/components/app-icons';
import { SEARCH_CHORD } from '@/components/domain/todo/todo-search';
import {
  SidebarCollapseButton,
  Sidebar as SidebarFrame,
  SidebarItem,
  SidebarSection,
  useSidebar,
} from '@/components/sidebar';
import { Button } from '@/components/ui/button';
import { chordLabel } from '@/components/ui/hotkey';
import { Plus, Search } from '@/components/ui/icons';
import { LoadState } from '@/components/ui/load-failure';
import { ProjectsDocument } from '@/lib/graphql';
import { cn } from '@/lib/utils';
import type { Place } from './places';

type SidebarProps = {
  places: readonly Place[];
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  onCreate: () => void;
  onSearch: () => void;
  onSignOut: () => void;
};

/** The persistent rail: every project, always one click away, and folded to icons when asked. */
export function Sidebar({ places, collapsed, onCollapsedChange, onCreate, onSearch, onSignOut }: SidebarProps) {
  const pathname = usePathname();
  const projectsQuery = useQuery(ProjectsDocument);
  const projects = projectsQuery.data?.projects ?? [];
  const placeRow = (place: Place) => (
    <Link key={place.href} href={place.href} asChild>
      <SidebarItem
        href={place.href}
        label={place.label}
        iconSlot={place.iconSlot}
        count={place.count}
        active={place.active}
      />
    </Link>
  );

  return (
    <SidebarFrame
      label="Telos"
      collapsed={collapsed}
      onCollapsedChange={onCollapsedChange}
      headerSlot={<SidebarHeader onCreate={onCreate} />}
      contentSlot={
        <View role="navigation" aria-label="Projects">
          {places.filter((place) => place.section === 'main').map(placeRow)}
          <SidebarSection
            title="Projects"
            status={
              /* Only when there is nothing to show. A refetch that fails while the
                 last good list is still on screen leaves it there — the rail is how
                 you get anywhere, and replacing it with an apology would strand the
                 reader on whatever page they are already on. */
              <LoadState
                query={projectsQuery}
                what="your projects"
                count={projects.length}
                compact
                emptySlot={<Text className="px-2 py-2 text-foreground/60 text-sm">No projects yet.</Text>}
              />
            }
            contentSlot={projects.map((project) => (
              <Link key={project.id} href={`/projects/${project.id}`} asChild>
                <SidebarItem
                  href={`/projects/${project.id}`}
                  label={project.name}
                  count={project.openTodoCount > 0 ? project.openTodoCount : undefined}
                  active={pathname === `/projects/${project.id}`}
                />
              </Link>
            ))}
          />
        </View>
      }
      footerSlot={
        <>
          <SidebarItem
            label="Search"
            iconSlot={<Search />}
            // The shortcut is a web keyboard's; on device there is none to show. Folded,
            // a badge that long would cover the icon, and the tooltip still names the row.
            count={Platform.OS === 'web' && !collapsed ? chordLabel(SEARCH_CHORD) : undefined}
            aria-label="Search todos"
            onPress={onSearch}
          />
          {places.filter((place) => place.section === 'footer').map(placeRow)}
          {/* A button, not a link: it does something rather than going somewhere. */}
          <SidebarItem label="Sign out" iconSlot={<LogOut />} onPress={onSignOut} />
          <SidebarCollapseButton />
        </>
      }
    />
  );
}

/** The brand and the one action the rail offers, both shrunk to a mark and an icon when folded. */
function SidebarHeader({ onCreate }: { onCreate: () => void }) {
  const { collapsed } = useSidebar();
  return (
    <>
      <Link
        href="/"
        aria-label="Telos"
        className={cn(
          'px-1 font-semibold text-foreground text-lg tracking-tight no-underline',
          collapsed && 'text-center',
        )}
      >
        {collapsed ? 'T' : 'Telos'}
      </Link>
      {/* It says what it does rather than leaving a bare `+` for the reader to
          interpret, and it wears `primary`: nothing else in the sidebar is filled,
          so the colour is the whole hierarchy. Folded, the label is its name. */}
      {collapsed ? (
        <Button size="icon-sm" aria-label="New project" onPress={onCreate} iconSlot={<Plus className="h-4 w-4" />} />
      ) : (
        <Button
          size="sm"
          className="w-full gap-2 rounded-lg"
          onPress={onCreate}
          iconSlot={<Plus className="h-4 w-4" />}
          content="New project"
        />
      )}
    </>
  );
}

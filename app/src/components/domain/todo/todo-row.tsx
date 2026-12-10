import { type ApolloCache, useMutation } from '@apollo/client';
import { useState } from 'react';
import { Pressable, Text, View, type ViewProps } from 'react-native';
import { Archive, Ellipsis } from '@/components/app-icons';
import { AiIgnoredBadge } from '@/components/domain/ai/ai-ignored-badge';
import type { LiveRun } from '@/components/domain/ai/project-activity';
import { LiveDot } from '@/components/domain/ai/run-log';
import { GithubLink } from '@/components/domain/github/github-link';
import { LabelBadge, type LabelSummary } from '@/components/domain/label/label-badge';
import { LabelMenuItems } from '@/components/domain/label/label-picker';
import { LaneBadge } from '@/components/domain/lane/lane-badge';
import { LaneMenuItems } from '@/components/domain/lane/lane-picker';
import { useMoveTodo } from '@/components/domain/lane/use-move-todo';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { isTyping, matchesChord } from '@/components/ui/hotkey';
import { ExternalLink, Pencil } from '@/components/ui/icons';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { bumpProjectCounts, type CachedLane, laneForCompletion, updateProjectTodos } from '@/lib/cache';
import { describeError } from '@/lib/errors';
import {
  AddTodoDependencyDocument,
  ArchiveTodoDocument,
  AttachTodoLabelDocument,
  CompleteTodoDocument,
  DetachTodoLabelDocument,
  RemoveTodoDependencyDocument,
  ReopenTodoDocument,
} from '@/lib/graphql';
import { laneLock } from '@/lib/lanes';
import { cn, HOVER_REVEAL } from '@/lib/utils';
import { DependencyMenuItems } from './dependency-picker';
import { DueBadge } from './due-badge';
import { TodoFormDialog } from './todo-form-dialog';
import { fromGithub, type TodoSummary } from './types';

/** A section's name inside the row's ⋯ menu: quieter than the rows it heads. */
const MENU_HEADING = 'px-2 pt-1.5 pb-1 font-medium text-foreground/60 text-xs';

export function TodoRow({
  todo,
  projectId,
  siblings,
  lanes,
  live,
}: {
  todo: TodoSummary;
  projectId: string;
  siblings: readonly TodoSummary[];
  lanes: readonly CachedLane[];
  /** The run working this todo now, when one is and AI is on for its project. */
  live?: LiveRun | undefined;
}) {
  const [editing, setEditing] = useState(false);
  const pulled = fromGithub(todo);
  const [actionError, setActionError] = useState<string | null>(null);

  // Nothing here refetches. Completing and deleting are arithmetic the client
  // can do itself; labels and dependencies are junction-table writes, and those
  // mutations return the whole todo, so Apollo normalizes the answer into every
  // list already holding it.
  const [completeTodo] = useMutation(CompleteTodoDocument);
  const [reopenTodo] = useMutation(ReopenTodoDocument);
  // No refetch of the archived list: it is on another tab, and asks the server
  // again whenever it is opened.
  const [archiveTodo] = useMutation(ArchiveTodoDocument);
  const [attachLabel] = useMutation(AttachTodoLabelDocument);
  const [detachLabel] = useMutation(DetachTodoLabelDocument);
  const [addDependency] = useMutation(AddTodoDependencyDocument);
  const [removeDependency] = useMutation(RemoveTodoDependencyDocument);
  const moveTodo = useMoveTodo(projectId);

  const done = todo.completedAt != null;

  /**
   * Write a completion — or its undo — into the cache.
   *
   * Runs twice per mutation: once for the optimistic response and once for the
   * server's. Apollo discards the optimistic layer before the second, so the
   * count delta lands exactly once, and the list rewrite is idempotent.
   */
  function writeCompletion(cache: ApolloCache<unknown>, completedAt: string | null, lane: CachedLane | null) {
    updateProjectTodos(cache, projectId, (todos) =>
      todos.map((row) => (row.id === todo.id ? { ...row, completedAt, lane: lane ?? row.lane } : row)),
    );
    // Blocked todos count as open, so only the tick moves the number.
    bumpProjectCounts(cache, projectId, { total: 0, open: completedAt == null ? 1 : -1 });
  }

  async function run(action: () => Promise<unknown>) {
    setActionError(null);
    try {
      await action();
    } catch (error) {
      setActionError(describeError(error));
    }
  }

  function toggleDone(next: boolean) {
    // The server stamps its own clock; this one only has to be a timestamp so
    // the row reads as done, and it is replaced by the real one milliseconds
    // later. Nothing is displayed from it.
    const completedAt = next ? new Date().toISOString() : null;
    // Ticking the box is also a move on the board: the server sends the todo to
    // the done lane, or back to the first open one, and the optimistic row has
    // to name the same column or the card would jump when the answer lands.
    const lane = laneForCompletion(lanes, completedAt);
    return run(() =>
      next
        ? completeTodo({
            variables: { id: todo.id },
            optimisticResponse: {
              completeTodo: { __typename: 'Todo', id: todo.id, completedAt, isBlocked: todo.isBlocked, lane },
            },
            update: (cache, { data }) => {
              if (data?.completeTodo) writeCompletion(cache, data.completeTodo.completedAt, data.completeTodo.lane);
            },
          })
        : reopenTodo({
            variables: { id: todo.id },
            optimisticResponse: {
              reopenTodo: { __typename: 'Todo', id: todo.id, completedAt: null, isBlocked: todo.isBlocked, lane },
            },
            update: (cache, { data }) => {
              if (data?.reopenTodo) writeCompletion(cache, data.reopenTodo.completedAt, data.reopenTodo.lane);
            },
          }),
    );
  }

  function archive() {
    return run(() =>
      archiveTodo({
        variables: { id: todo.id },
        optimisticResponse: { deleteTodo: { __typename: 'Todo', id: todo.id } },
        update(cache, { data }) {
          if (!data?.deleteTodo) return;
          updateProjectTodos(cache, projectId, (todos) => todos.filter((row) => row.id !== todo.id));
          bumpProjectCounts(cache, projectId, { total: -1, open: done ? 0 : -1 });
          // The row is out of every list that named it; drop the entity too,
          // or it sits in the cache for the rest of the session.
          cache.evict({ id: cache.identify({ __typename: 'Todo', id: todo.id }) });
        },
      }),
    );
  }

  function toggleLabel(label: LabelSummary, attach: boolean) {
    return run(() =>
      attach
        ? attachLabel({ variables: { todoId: todo.id, labelId: label.id } })
        : detachLabel({ variables: { todoId: todo.id, labelId: label.id } }),
    );
  }

  function moveToLane(lane: CachedLane) {
    return run(() => moveTodo(todo, lane));
  }

  function toggleDependency(dependsOnTodoId: string, add: boolean) {
    return run(() =>
      add
        ? addDependency({ variables: { todoId: todo.id, dependsOnTodoId } })
        : removeDependency({ variables: { todoId: todo.id, dependsOnTodoId } }),
    );
  }

  function onRowKeyDown(event: KeyboardEvent) {
    if (matchesChord(event, 'e') === false || isTyping(event.target)) return;
    event.preventDefault();
    setEditing(true);
  }

  return (
    // `e` edits, scoped to the row rather than the document, because "the
    // focused todo" is a fact only the row knows. Any focused child counts —
    // the checkbox, the title, an action — since all of them are unambiguously
    // *this* todo. Radix portals its popovers out of here, so an open picker
    // never sees it. (`onKeyDown` is web-only; react-native-web forwards it to
    // the `<div>`, and there is no hardware-key equivalent on device.)
    // `role="group"` because that is what the row is — a named cluster of
    // controls acting on one todo.
    <View
      role="group"
      aria-label={todo.title}
      // Spread and cast because React Native's `ViewProps` does not declare the
      // DOM keyboard props react-native-web forwards.
      {...({ onKeyDown: onRowKeyDown } as ViewProps)}
      className="group rounded-lg border border-foreground/10 bg-secondary px-3 py-2.5"
    >
      <View className="flex-row items-start gap-3">
        {/* A todo from GitHub is completed there: its lane says whether it is done. */}
        {pulled ? null : (
          <Checkbox
            checked={done}
            // A blocked todo's checkbox is disabled rather than hidden: the row
            // still says why, and the affordance stays where the eye expects it.
            disabled={todo.isBlocked && !done}
            onCheckedChange={toggleDone}
            accessibilityLabel={done ? `Reopen ${todo.title}` : `Complete ${todo.title}`}
            className="mt-0.5"
          />
        )}

        <View className="min-w-0 flex-1">
          {/* The lane sits with the title rather than below it, so the list
              reads as one line per todo and still says which column it is in. */}
          <View className="flex-row items-start gap-2">
            {/* Pressable rather than text: the title is how a todo is opened,
                and until it was one it was not reachable by keyboard at all.
                Styled flat so the row still reads as text — the affordance is
                the hover underline and the focus ring, not a control. */}
            <Pressable
              role="button"
              onPress={() => setEditing(true)}
              className="min-w-0 flex-1 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-active focus-visible:ring-offset-1"
            >
              <Text
                className={cn(
                  'text-foreground text-sm leading-5 hover:underline',
                  done && 'text-foreground/60 line-through',
                )}
              >
                {todo.title}
              </Text>
            </Pressable>
            <DueBadge dueAt={todo.dueAt} done={done} className="mt-px" />
            {todo.lane && !todo.lane.isDone ? <LaneBadge lane={todo.lane} className="mt-px" /> : null}
            <AiIgnoredBadge ignored={todo.aiIgnored} className="mt-px" />
            {todo.githubUrl ? (
              <GithubLink
                url={todo.githubUrl}
                label={`Open “${todo.title}” on GitHub`}
                className="mt-0.5 text-foreground/60 hover:text-foreground"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </GithubLink>
            ) : null}
          </View>

          {/* The same line the board card draws, so the list says as much
              about an agent at work as the board does. */}
          {live ? (
            <View className="mt-1 flex-row items-center gap-2">
              <LiveDot />
              <Text numberOfLines={1} className="min-w-0 flex-1 text-foreground/60 text-xs">
                {live.cancelRequestedAt ? 'Stopping' : 'Working'}
                {live.agent ? ` · ${live.agent.name}` : ''}
              </Text>
            </View>
          ) : null}

          {/* One line of the notes, because their presence is otherwise
              invisible — a todo with a paragraph behind it looks exactly like
              one without. */}
          {todo.notes ? (
            <Text numberOfLines={1} className="mt-1 text-foreground/60 text-xs">
              {todo.notes}
            </Text>
          ) : null}

          {todo.isBlocked && !done ? (
            <Text className="mt-1 text-foreground/60 text-xs">
              Blocked by {todo.blockedBy.map((blocker) => blocker.title).join(', ')}
            </Text>
          ) : null}

          {todo.labels.length > 0 ? (
            <View className="mt-2 flex-row flex-wrap gap-1">
              {todo.labels.map((label) => (
                <LabelBadge key={label.id} label={label} onRemove={() => toggleLabel(label, false)} />
              ))}
            </View>
          ) : null}

          {actionError ? (
            <Text className="mt-1 text-negative text-xs" aria-live="polite">
              {actionError}
            </Text>
          ) : null}
        </View>

        {/* Every action the row offers, behind one ⋯ so the title keeps the
            width (five icons took most of a narrow card). It appears on hover
            or focus (`HOVER_REVEAL` — always shown off web). The actions come
            first and the lists after, so Archive is not below a long list of
            dependencies. */}
        <View className={cn('h-5 shrink-0 flex-row items-center focus-within:opacity-100', HOVER_REVEAL)}>
          <Menu>
            <MenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                className="text-foreground/60"
                aria-label={`Actions for ${todo.title}`}
                iconSlot={<Ellipsis className="h-4 w-4" />}
              />
            </MenuTrigger>
            <MenuContent align="end" aria-label={`Actions for ${todo.title}`} className="max-h-96 overflow-y-auto">
              <MenuItem iconSlot={<Pencil />} label="Edit" onSelect={() => setEditing(true)} />
              {/* No confirmation: archiving is undone from the Archived view. A todo from
                  GitHub is archived, and moved between lanes, on GitHub. */}
              {pulled ? null : <MenuItem iconSlot={<Archive />} label="Archive" onSelect={() => void archive()} />}
              {lanes.length > 0 && !pulled ? (
                <>
                  <MenuSeparator />
                  <Text className={MENU_HEADING}>Lane</Text>
                  <LaneMenuItems
                    lanes={lanes}
                    current={todo.lane}
                    onSelect={moveToLane}
                    lockedReason={laneLock(todo)}
                  />
                </>
              ) : null}
              <MenuSeparator />
              <Text className={MENU_HEADING}>Labels</Text>
              <LabelMenuItems attached={todo.labels} onToggle={toggleLabel} />
              <MenuSeparator />
              <Text className={MENU_HEADING}>Waits on</Text>
              <DependencyMenuItems todo={todo} candidates={siblings} onToggle={toggleDependency} />
            </MenuContent>
          </Menu>
        </View>
      </View>

      <TodoFormDialog open={editing} onOpenChange={setEditing} todo={todo} />
    </View>
  );
}

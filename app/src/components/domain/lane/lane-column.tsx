import { useState } from 'react';
import { Text, View } from 'react-native';
import type { LaneAgentFieldsFragment } from '@/__generated__/graphql';
import { Ellipsis } from '@/components/app-icons';
import type { TodoSummary } from '@/components/domain/todo/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Check, ChevronLeft, ChevronRight, CircleCheck, Pencil, Settings, Trash2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import type { CachedLane } from '@/lib/cache';
import { cn } from '@/lib/utils';
import { type BoardAi, BoardCard } from './board-card';
import type { CardMark } from './card-marks';
import { DropLane } from './drag-surfaces';
import type { LaneSummary } from './lane-badge';
import { LaneTodoComposer } from './lane-todo-composer';

/**
 * One column of the board: a droppable region and everything the column itself
 * can be told to do.
 *
 * Every action here has a keyboard route — reordering is a menu item rather
 * than a second kind of drag, because a board whose columns can only be
 * rearranged by pointer is a board half the people using it cannot rearrange.
 */
export function LaneColumn({
  lane,
  lanes,
  todos,
  onMove,
  onEdit,
  onRename,
  onReorder,
  onToggleDone,
  onDelete,
  onCreateTodo,
  laneAgent,
  agentName,
  onEditAgent,
  ai,
  marks,
  followsGithub = false,
}: {
  lane: CachedLane;
  lanes: readonly CachedLane[];
  todos: readonly TodoSummary[];
  onMove: (todo: TodoSummary, lane: LaneSummary) => void;
  onEdit: (todo: TodoSummary) => void;
  onRename: (name: string) => void;
  onReorder: (delta: number) => void;
  onToggleDone: () => void;
  onDelete: () => void;
  /** Adds a todo with this title to the bottom of the lane. */
  onCreateTodo: (title: string) => void;
  /**
   * The lane's agent settings: `undefined` while AI is off for the project,
   * when a lane cannot have an agent and the menu does not offer it.
   */
  laneAgent?: LaneAgentFieldsFragment | null | undefined;
  agentName?: string | undefined;
  onEditAgent?: (() => void) | undefined;
  /** What the project's agents are doing to its cards, while AI is on for it. */
  ai?: BoardAi | undefined;
  /** What the board's cards have to show, by todo id. */
  marks?: ReadonlyMap<string, CardMark> | undefined;
  /**
   * Set when its board changes on GitHub only: no menu, no composer, and cards that stay put. The
   * menu's one other item, Agent…, needs AI on the project, which a followed project cannot have.
   */
  followsGithub?: boolean | undefined;
}) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(lane.name);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const index = lanes.findIndex((row) => row.id === lane.id);

  function submitName() {
    if (!renaming) return;
    const trimmed = name.trim();
    setRenaming(false);
    if (trimmed === '' || trimmed === lane.name) {
      setName(lane.name);
      return;
    }
    onRename(trimmed);
  }

  return (
    <View role="region" aria-label={lane.name} className="w-72 shrink-0 gap-2">
      <View className="h-8 flex-row items-center gap-2 px-1">
        {renaming ? (
          <Input
            autoFocus
            value={name}
            aria-label={`Rename ${lane.name}`}
            className="h-7 flex-1 py-1"
            onChangeText={setName}
            onSubmitEditing={submitName}
            onBlur={submitName}
            onEscape={() => {
              setName(lane.name);
              setRenaming(false);
            }}
          />
        ) : (
          <>
            {lane.isDone ? (
              <CircleCheck className="h-4 w-4 shrink-0 text-foreground/60" aria-label="Marks work done" />
            ) : null}
            <Text
              role="heading"
              aria-level={3}
              numberOfLines={1}
              className="min-w-0 flex-1 font-medium text-foreground text-sm"
            >
              {lane.name}
            </Text>
            {laneAgent?.agentId ? (
              <Badge variant="secondary" aria-label={`Worked by ${agentName ?? 'an agent'}`}>
                Agent
              </Badge>
            ) : null}
            <Text className="shrink-0 text-foreground/60 text-xs tabular-nums">{todos.length}</Text>
          </>
        )}

        {followsGithub ? null : (
          <Menu>
            <MenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`${lane.name} lane actions`}
                iconSlot={<Ellipsis className="h-4 w-4" />}
              />
            </MenuTrigger>
            <MenuContent align="end" className="w-56">
              <MenuItem
                label="Rename"
                iconSlot={<Pencil className="h-3.5 w-3.5" />}
                focusesElsewhere
                onSelect={() => setRenaming(true)}
              />
              <MenuItem
                label="Marks work done"
                iconSlot={<Check className={cn('h-3.5 w-3.5', !lane.isDone && 'opacity-0')} />}
                onSelect={onToggleDone}
              />
              {onEditAgent ? (
                <MenuItem label="Agent…" iconSlot={<Settings className="h-3.5 w-3.5" />} onSelect={onEditAgent} />
              ) : null}
              <MenuItem
                label="Move left"
                iconSlot={<ChevronLeft className="h-3.5 w-3.5" />}
                disabled={index <= 0}
                onSelect={() => onReorder(-1)}
              />
              <MenuItem
                label="Move right"
                iconSlot={<ChevronRight className="h-3.5 w-3.5" />}
                disabled={index < 0 || index >= lanes.length - 1}
                onSelect={() => onReorder(1)}
              />
              {/* The last lane has nowhere to send its todos, and a project
                without a board is a project whose Board tab is empty. */}
              <MenuItem
                label="Delete lane"
                iconSlot={<Trash2 className="h-3.5 w-3.5" />}
                destructive
                disabled={lanes.length <= 1}
                onSelect={() => setConfirmingDelete(true)}
              />
            </MenuContent>
          </Menu>
        )}
      </View>

      <DropLane
        laneId={lane.id}
        itemIds={todos.map((todo) => todo.id)}
        // An empty lane is an outline to drop into rather than a filled panel.
        className={cn(
          'min-h-32 flex-1 gap-2 rounded-lg p-2 transition-colors',
          todos.length === 0 ? 'border border-foreground/10 border-dashed' : 'bg-foreground/10',
        )}
        overClassName="bg-hover"
      >
        {todos.map((todo) => (
          <BoardCard
            key={todo.id}
            todo={todo}
            lanes={lanes}
            onMove={(target) => onMove(todo, target)}
            onEdit={() => onEdit(todo)}
            mark={marks?.get(todo.id)}
            live={ai?.live.get(todo.id)}
            stuck={ai?.stuck.get(todo.id)}
            waiting={ai?.waiting.get(todo.id)}
            onWatch={ai ? () => ai.onWatch(todo) : undefined}
            onRetry={ai ? () => ai.onRetry(todo) : undefined}
            onRun={ai ? () => ai.onRun(todo) : undefined}
            followsGithub={followsGithub}
          />
        ))}
        {todos.length === 0 && followsGithub ? (
          <Text className="flex-1 px-1 py-2 text-foreground/60 text-xs">Nothing here on GitHub.</Text>
        ) : null}
        {todos.length === 0 && !followsGithub ? (
          <>
            <Text className="flex-1 px-1 py-2 text-foreground/60 text-xs">Drop a todo here.</Text>
            <LaneTodoComposer laneName={lane.name} onCreate={onCreateTodo} />
          </>
        ) : null}
      </DropLane>

      <ConfirmDialog
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        title={`Delete “${lane.name}”?`}
        description={`The column goes away. The ${todos.length === 1 ? 'todo' : 'todos'} in it ${
          todos.length === 1 ? 'is' : 'are'
        } kept and moved to the column their completion implies.`}
        confirmLabel="Delete"
        onConfirm={() => {
          setConfirmingDelete(false);
          onDelete();
        }}
      />
    </View>
  );
}

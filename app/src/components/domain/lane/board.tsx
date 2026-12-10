import { useMutation, useQuery } from '@apollo/client';
import { useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { LaneAgentDialog } from '@/components/domain/ai/lane-agent-dialog';
import type { LiveRun, StuckTodo, WaitingTodo } from '@/components/domain/ai/project-activity';
import { WatchRunDialog } from '@/components/domain/ai/watch-run-dialog';
import { TodoFormDialog } from '@/components/domain/todo/todo-form-dialog';
import type { TodoSummary } from '@/components/domain/todo/types';
import { useCreateTodo } from '@/components/domain/todo/use-create-todo';
import { useAi } from '@/lib/ai';
import type { CachedLane } from '@/lib/cache';
import { describeError } from '@/lib/errors';
import {
  CardMarksDocument,
  ProjectActivityDocument,
  ProjectLaneAgentsDocument,
  RetryTodoDocument,
  RunTodoDocument,
} from '@/lib/graphql';
import { todosInLane } from '@/lib/lanes';
import { type BoardAi, BoardCardBody } from './board-card';
import { marksByTodo } from './card-marks';
import { DragBoard } from './drag-surfaces';
import type { Drop } from './drag-surfaces-base';
import type { LaneSummary } from './lane-badge';
import { LaneColumn } from './lane-column';
import { LaneComposer } from './lane-composer';
import { useLaneActions } from './use-lane-actions';
import { useMoveTodo } from './use-move-todo';

/**
 * The project's todos as columns.
 *
 * The board shows the same rows as the list and changes them the same way —
 * `position` is project-wide and completion follows the done lane — so the two
 * tabs are two drawings of one list rather than two states to keep in step.
 *
 * Dragging is the obvious gesture and reaches only a pointer, so every move it
 * offers is also a menu item: each card carries "Move to", each column header
 * carries its own actions.
 *
 * With AI on for the account and the project, a column can also have an agent,
 * and its settings are read here in a query of their own: the columns do not
 * exist in the schema otherwise, so `LaneFields` cannot carry them.
 *
 * What each card says about its notes and its last run comes in one query for
 * the board, which follows `boardChanged` like every other active query.
 */
export function Board({
  projectId,
  aiEnabled = false,
  followsGithub = false,
  lanes,
  todos,
  live,
  stuck,
  waiting,
  nextPosition,
}: {
  projectId: string;
  /** The project's own AI switch. */
  aiEnabled?: boolean;
  /** Set when the project follows a GitHub project, whose board changes on GitHub only for now. */
  followsGithub?: boolean;
  lanes: readonly CachedLane[];
  todos: readonly TodoSummary[];
  /** The runs working todos now, by todo id. The page polls it, for its header too. */
  live?: ReadonlyMap<string, LiveRun> | undefined;
  /** The todos an agent stopped on, by todo id, from the same poll. */
  stuck?: ReadonlyMap<string, StuckTodo> | undefined;
  /** The todos waiting to be asked for, or asked for and not yet started, from the same poll. */
  waiting?: ReadonlyMap<string, WaitingTodo> | undefined;
  /** Where a new todo goes in the project's order: after every todo, filtered out or not. */
  nextPosition: number;
}) {
  const [dragging, setDragging] = useState<TodoSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  // One dialog for the whole board rather than one per card: it is modal, so
  // only ever one can be open, and mounting dozens would cost a Radix portal
  // each for a surface nobody has asked for yet.
  const [editing, setEditing] = useState<TodoSummary | null>(null);

  const ai = useAi();
  const agentsOn = ai.on && aiEnabled;
  const laneAgentsQuery = useQuery(ProjectLaneAgentsDocument, { variables: { projectId }, skip: !agentsOn });
  const laneAgents = useMemo(
    () => new Map((laneAgentsQuery.data?.lanes ?? []).map((row) => [row.id, row])),
    [laneAgentsQuery.data],
  );
  const agents = laneAgentsQuery.data?.agents ?? [];
  const [agentLane, setAgentLane] = useState<CachedLane | null>(null);
  const [watching, setWatching] = useState<TodoSummary | null>(null);
  const shownLive = agentsOn ? live : undefined;
  const [retryTodo] = useMutation(RetryTodoDocument, { refetchQueries: [ProjectActivityDocument] });
  const [runTodo] = useMutation(RunTodoDocument, { refetchQueries: [ProjectActivityDocument] });
  const boardAi: BoardAi | undefined = shownLive
    ? {
        live: shownLive,
        stuck: stuck ?? new Map(),
        waiting: waiting ?? new Map(),
        onWatch: setWatching,
        onRetry: (todo) => run(() => retryTodo({ variables: { id: todo.id } })),
        onRun: (todo) => run(() => runTodo({ variables: { id: todo.id } })),
      }
    : undefined;

  // A board that cannot read its marks is still a board, so a failure here is
  // left unsaid: the cards draw without them.
  const marksQuery = useQuery(CardMarksDocument, { variables: { projectId }, fetchPolicy: 'cache-and-network' });
  const marks = useMemo(() => marksByTodo(marksQuery.data?.cardMarks), [marksQuery.data]);

  const actions = useLaneActions(projectId);
  const moveTodo = useMoveTodo(projectId);
  const { create: createTodo } = useCreateTodo(projectId, lanes);

  // Returns the promise so a caller that awaits — LaneComposer does — is
  // awaiting something that cannot reject. Every lane action goes through
  // here; one that does not is a silent failure by construction.
  function run(action: () => Promise<unknown>): Promise<void> {
    setError(null);
    return action().then(
      () => undefined,
      (reason) => setError(describeError(reason)),
    );
  }

  function onDragStart(id: string) {
    setDragging(todos.find((todo) => todo.id === id) ?? null);
  }

  function onDrop({ activeId, overId, overLaneId }: Drop) {
    setDragging(null);

    const todo = todos.find((row) => row.id === activeId);
    if (!todo) return;

    // A drop lands either on a column or on a card in one; over a card, the
    // lane comes from the sortable context the card belongs to.
    const onColumn = lanes.find((row) => row.id === overId);
    const laneId = onColumn?.id ?? overLaneId;
    const lane = lanes.find((row) => row.id === laneId);
    if (!lane) return;

    const inLane = todosInLane(todos, lane.id);
    const at = onColumn ? -1 : inLane.findIndex((row) => row.id === overId);
    run(() => moveTodo(todo, lane, at < 0 ? inLane.length : at));
  }

  function move(todo: TodoSummary, lane: LaneSummary) {
    const target = lanes.find((row) => row.id === lane.id);
    if (target) run(() => moveTodo(todo, target));
  }

  return (
    <View className="gap-2">
      {error ? (
        <Text className="text-negative text-sm" aria-live="polite">
          {error}
        </Text>
      ) : null}

      <DragBoard
        onDragStart={onDragStart}
        onDrop={onDrop}
        onDragCancel={() => setDragging(null)}
        overlay={
          dragging ? (
            <BoardCardBody
              todo={dragging}
              lanes={lanes}
              mark={marks.get(dragging.id)}
              live={shownLive?.get(dragging.id)}
            />
          ) : null
        }
      >
        <ScrollView horizontal contentContainerClassName="flex-row items-start gap-3 pb-2">
          {lanes.map((lane) => (
            <LaneColumn
              key={lane.id}
              lane={lane}
              lanes={lanes}
              todos={todosInLane(todos, lane.id)}
              onMove={move}
              onEdit={setEditing}
              onRename={(name) => run(() => actions.renameLane(lane, name))}
              onReorder={(delta) => run(() => actions.moveLane(lanes, lane, delta))}
              onToggleDone={() => run(() => actions.toggleDoneLane(lane))}
              onDelete={() => run(() => actions.deleteLane(lane))}
              onCreateTodo={(title) => run(() => createTodo(title, nextPosition, lane))}
              laneAgent={agentsOn ? (laneAgents.get(lane.id) ?? null) : undefined}
              agentName={agents.find((agent) => agent.id === laneAgents.get(lane.id)?.agentId)?.name}
              // Offered once the settings are in, so a save cannot overwrite them with defaults.
              onEditAgent={agentsOn && laneAgentsQuery.data ? () => setAgentLane(lane) : undefined}
              ai={boardAi}
              marks={marks}
              followsGithub={followsGithub}
            />
          ))}
          {followsGithub ? null : (
            <LaneComposer onCreate={(name) => run(() => actions.createLane(name, lanes.length))} />
          )}
        </ScrollView>
      </DragBoard>

      {/* Todos with no lane at all only happen between a lane being deleted and
          the refetch that rehomes them, but saying so beats them vanishing. */}
      {todos.some((todo) => todo.lane == null) ? (
        <Text className="text-foreground/60 text-xs">Some todos are not in a lane yet. Reload to place them.</Text>
      ) : null}

      {/* Keyed by id so reopening on a different card resets the form, and
          unmounted while closed so a stale todo cannot be edited after the
          board has moved on from it. */}
      {editing ? (
        <TodoFormDialog key={editing.id} open onOpenChange={(next) => !next && setEditing(null)} todo={editing} />
      ) : null}

      {/* Keyed by todo: the dialog follows the todo from run to run, and
          stays open on the last one after the todo's run ends. */}
      {watching ? (
        <WatchRunDialog
          key={watching.id}
          open
          onOpenChange={(next) => !next && setWatching(null)}
          todoTitle={watching.title}
          live={shownLive?.get(watching.id)}
        />
      ) : null}

      {agentLane && agentsOn ? (
        <LaneAgentDialog
          key={agentLane.id}
          open
          onOpenChange={(next) => !next && setAgentLane(null)}
          lane={agentLane}
          lanes={lanes}
          settings={laneAgents.get(agentLane.id) ?? null}
          laneAgents={laneAgentsQuery.data?.lanes ?? []}
          agents={agents}
        />
      ) : null}
    </View>
  );
}

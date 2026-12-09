import { Pressable, Text, View } from 'react-native';
import { AiIgnoredBadge } from '@/components/domain/ai/ai-ignored-badge';
import type { LiveRun, StuckTodo, WaitingTodo } from '@/components/domain/ai/project-activity';
import { LiveDot } from '@/components/domain/ai/run-log';
import { GithubLink } from '@/components/domain/github/github-link';
import { LabelBadge } from '@/components/domain/label/label-badge';
import { DueBadge } from '@/components/domain/todo/due-badge';
import type { TodoSummary } from '@/components/domain/todo/types';
import { Button } from '@/components/ui/button';
import { ExternalLink } from '@/components/ui/icons';
import { Progress } from '@/components/ui/progress';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { laneLock } from '@/lib/lanes';
import { cn, HOVER_REVEAL } from '@/lib/utils';
import { type CardMark, CardMarks } from './card-marks';
import { DraggableCard } from './drag-surfaces';
import type { LaneSummary } from './lane-badge';
import { LanePicker } from './lane-picker';

/** What the project's agents are doing to the board's cards, and what a person can do about it. */
export interface BoardAi {
  /** The run working each todo now, by todo id. */
  live: ReadonlyMap<string, LiveRun>;
  /** The todos an agent gave up on or finished with, by todo id. */
  stuck: ReadonlyMap<string, StuckTodo>;
  /** The todos an agent would work if asked, or has been asked to, by todo id. */
  waiting: ReadonlyMap<string, WaitingTodo>;
  onWatch: (todo: TodoSummary) => void;
  onRetry: (todo: TodoSummary) => void;
  onRun: (todo: TodoSummary) => void;
}

/**
 * The card itself, without any knowledge of dragging — the board renders this
 * twice, once in place and once inside the drag overlay, and the two have to be
 * the same object or the card would change shape as it is picked up.
 */
export function BoardCardBody({
  todo,
  lanes,
  onMove,
  onEdit,
  mark,
  live,
  stuck,
  waiting,
  onWatch,
  onRetry,
  onRun,
  className,
}: {
  todo: TodoSummary;
  lanes: readonly LaneSummary[];
  onMove?: (lane: LaneSummary) => void;
  onEdit?: () => void;
  /** Its notes and how its last run went, when there is something to say. */
  mark?: CardMark | undefined;
  /** The run working this todo now, when one is. */
  live?: LiveRun | undefined;
  /** Why an agent stopped on it, when one did and it waits on a person. */
  stuck?: StuckTodo | undefined;
  /** Set when its project does not run by itself and an agent would work it if asked, or has been. */
  waiting?: WaitingTodo | undefined;
  onWatch?: (() => void) | undefined;
  onRetry?: (() => void) | undefined;
  onRun?: (() => void) | undefined;
  className?: string;
}) {
  const done = todo.completedAt != null;
  const locked = laneLock(todo);
  const titleClass = cn('text-foreground text-sm leading-5', done && 'text-foreground/60 line-through');
  const blockedBy = todo.isBlocked && !done ? todo.blockedBy.map((blocker) => blocker.title).join(', ') : null;

  const card = (
    <View
      className={cn(
        'group rounded-lg border border-foreground/10 bg-secondary px-3 py-2.5 shadow-sm',
        live && 'border-info/40',
        !live && stuck && 'border-warning/40',
        // Blocked reads at a glance down a column as a red edge; what blocks it
        // is on hover, and in hidden text for a screen reader.
        blockedBy && 'border-l-4 border-l-negative',
        className,
      )}
    >
      <View className="flex-row items-start gap-2">
        {/* A button on the board too, so both views open a todo the same way.
            Safe inside the draggable because the pointer sensor waits for five
            pixels of travel — a click that does not move is a click. The drag
            overlay passes no handler and so renders plain text, which is right:
            a card in flight is not something to click. */}
        {onEdit ? (
          <Pressable
            role="button"
            onPress={onEdit}
            className="min-w-0 flex-1 rounded-sm focus-visible:ring-2 focus-visible:ring-active focus-visible:ring-offset-1"
          >
            <Text className={cn(titleClass, 'hover:underline')}>{todo.title}</Text>
          </Pressable>
        ) : (
          <Text className={cn('min-w-0 flex-1', titleClass)}>{todo.title}</Text>
        )}
        {/* The keyboard's way to do what the pointer does by dragging. Kept in
            the card rather than the column so the two routes name the same
            todo. */}
        {onMove ? (
          <LanePicker
            lanes={lanes}
            current={todo.lane}
            onSelect={onMove}
            lockedReason={locked}
            align="end"
            size="icon-xs"
            className={cn('-mr-1 -mt-1 focus-visible:opacity-100', HOVER_REVEAL)}
          />
        ) : null}
        {/* A todo pulled from GitHub opens there too: its issue or pull request is where it changes. */}
        {todo.githubUrl ? (
          <GithubLink
            url={todo.githubUrl}
            label={`Open “${todo.title}” on GitHub`}
            className="-mr-1 p-0.5 text-foreground/60 hover:text-foreground"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </GithubLink>
        ) : null}
      </View>

      {todo.dueAt || todo.notes ? (
        <View className="mt-1.5 min-w-0 flex-row items-center gap-2">
          <DueBadge dueAt={todo.dueAt} done={done} />
          {todo.notes ? (
            <Text numberOfLines={1} className="min-w-0 shrink text-foreground/60 text-xs">
              {todo.notes}
            </Text>
          ) : null}
        </View>
      ) : null}

      {todo.splitAt ? (
        // A bar reads at a glance across a column of cards; the count beside it
        // keeps the exact figure, and the bar's own label says it in words.
        <View className="mt-2 flex-row items-center gap-2">
          <Progress
            value={todo.donePieceCount}
            max={todo.pieceCount}
            label={`Pieces of “${todo.title}” done`}
            valueLabel={`${todo.donePieceCount} of ${todo.pieceCount} pieces done`}
            className="h-1.5 flex-1"
          />
          <Text aria-hidden className="shrink-0 text-foreground/60 text-xs tabular-nums">
            {todo.donePieceCount}/{todo.pieceCount}
          </Text>
        </View>
      ) : null}

      {blockedBy ? <Text className="sr-only">Blocked by {blockedBy}</Text> : null}

      {todo.labels.length > 0 ? (
        <View className="mt-2 flex-row flex-wrap gap-1">
          {todo.labels.map((label) => (
            <LabelBadge key={label.id} label={label} />
          ))}
        </View>
      ) : null}

      <AiIgnoredBadge ignored={todo.aiIgnored} className="mt-2" />

      {mark ? <CardMarks mark={mark} todoTitle={todo.title} /> : null}

      {live ? (
        <View className="mt-2 flex-row items-center gap-2">
          <LiveDot />
          <Text numberOfLines={1} className="min-w-0 flex-1 text-foreground/60 text-xs">
            {live.cancelRequestedAt ? 'Stopping' : 'Working'}
            {live.agent ? ` · ${live.agent.name}` : ''}
          </Text>
          {onWatch ? (
            <Button
              variant="ghost"
              size="xs"
              className="-my-1 -mr-2"
              aria-label={`Watch the agent work “${todo.title}”`}
              onPress={onWatch}
              content="Watch"
            />
          ) : null}
        </View>
      ) : stuck ? (
        <View className="mt-2 flex-row items-start gap-2">
          <Text numberOfLines={2} className="min-w-0 flex-1 text-xs text-warning">
            {stuck.reason ?? 'An agent stopped on it.'}
          </Text>
          {onRetry ? (
            <Button
              variant="ghost"
              size="xs"
              className="-my-1 -mr-2"
              aria-label={`Send “${todo.title}” round again`}
              onPress={onRetry}
              content="Retry"
            />
          ) : null}
        </View>
      ) : waiting ? (
        <View className="mt-2 flex-row items-center gap-2">
          <Text numberOfLines={1} className="min-w-0 flex-1 text-foreground/60 text-xs">
            {waiting.awaitsRun
              ? 'Waiting to be run'
              : waiting.following && !waiting.runRequested
                ? 'Following · waiting for an agent'
                : 'Waiting for an agent'}
          </Text>
          {onRun && waiting.awaitsRun ? (
            <Button
              variant="ghost"
              size="xs"
              className="-my-1 -mr-2"
              aria-label={`Run “${todo.title}” now`}
              onPress={onRun}
              content="Run now"
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );

  if (!blockedBy) return card;

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>{card}</TooltipTrigger>
        <TooltipContent side="top">Blocked by {blockedBy}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** A card in its column, draggable by pointer and by keyboard. */
export function BoardCard({
  todo,
  lanes,
  onMove,
  onEdit,
  mark,
  live,
  stuck,
  waiting,
  onWatch,
  onRetry,
  onRun,
  followsGithub = false,
}: {
  todo: TodoSummary;
  lanes: readonly LaneSummary[];
  onMove: (lane: LaneSummary) => void;
  onEdit: () => void;
  mark?: CardMark | undefined;
  live?: LiveRun | undefined;
  stuck?: StuckTodo | undefined;
  waiting?: WaitingTodo | undefined;
  onWatch?: (() => void) | undefined;
  onRetry?: (() => void) | undefined;
  onRun?: (() => void) | undefined;
  /** Set when its board changes on GitHub only: the card neither drags nor offers a lane. */
  followsGithub?: boolean | undefined;
}) {
  // A blocked card is not draggable — the same choice the row's checkbox makes,
  // disabling the affordance rather than letting it fail — but it stays a drop
  // target, so the cards around it can still be reordered over it.
  return (
    <DraggableCard id={todo.id} laneId={todo.lane?.id} locked={followsGithub || laneLock(todo) != null}>
      <BoardCardBody
        todo={todo}
        lanes={lanes}
        onMove={followsGithub ? undefined : onMove}
        onEdit={onEdit}
        mark={mark}
        live={live}
        stuck={stuck}
        waiting={waiting}
        onWatch={onWatch}
        onRetry={onRetry}
        onRun={onRun}
      />
    </DraggableCard>
  );
}

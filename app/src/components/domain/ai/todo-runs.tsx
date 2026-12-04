import { useMutation, useQuery } from '@apollo/client';
import { type ReactNode, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { ArtifactFieldsFragment } from '@/__generated__/graphql';
import { MessageSquare } from '@/components/app-icons';
import { List } from '@/components/list';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Trash2 } from '@/components/ui/icons';
import { LoadState } from '@/components/ui/load-failure';
import { describeError } from '@/lib/errors';
import { DeleteArtifactDocument, TodoRunsDocument } from '@/lib/graphql';
import { RUN_POLL_MS, RunRow } from './run-row';

// A todo's runs — each time a lane's agent worked it — and the artifacts
// made for it, by those runs or by a client outside one. Drawn only while AI is
// on for the account and the project; the todo dialog decides that, from the
// same query this reads.

export function useTodoRuns(todoId: string, { skip = false }: { skip?: boolean } = {}) {
  return useQuery(TodoRunsDocument, { variables: { id: todoId }, skip, fetchPolicy: 'cache-and-network' });
}

export function TodoRuns({
  todoId,
  pollMs = RUN_POLL_MS,
  onOpenNote,
}: {
  todoId: string;
  pollMs?: number;
  /** Opens the thread at a note an agent left, when an artifact is one. */
  onOpenNote?: (noteId: string) => void;
}) {
  const query = useTodoRuns(todoId);
  const runs = query.data?.todo?.runs ?? [];
  const artifacts = query.data?.todo?.artifacts ?? [];
  const live = runs.some((run) => run.status === 'running');
  const { startPolling, stopPolling } = query;

  // Asked again only while something is running: a finished run never changes,
  // and a todo nobody is working has nothing new to say.
  useEffect(() => {
    if (live) startPolling(pollMs);
    else stopPolling();
    return () => stopPolling();
  }, [live, pollMs, startPolling, stopPolling]);

  return (
    <View className="gap-6">
      <View className="gap-2">
        <LoadState
          query={query}
          what="the runs"
          count={runs.length}
          emptySlot={<Text className="text-foreground/60 text-sm">No agent has worked this todo yet.</Text>}
        />
        <List label="Runs" contentSlot={runs.map((run) => <RunRow key={run.id} run={run} pollMs={pollMs} />)} />
      </View>

      {artifacts.length === 0 ? null : (
        <View className="gap-2">
          <Text role="heading" aria-level={3} className="font-medium text-foreground text-sm">
            Artifacts
          </Text>
          <List
            label="Artifacts"
            divided={false}
            contentSlot={artifacts.map((artifact) => (
              <ArtifactRow key={artifact.id} artifact={artifact} onOpenNote={onOpenNote} />
            ))}
          />
        </View>
      )}
    </View>
  );
}

/** Where an artifact's location says it is a note on the todo: `telos:note/<id>`. */
const NOTE_LOCATION = 'telos:note/';

/**
 * The note an artifact is, if it is one.
 *
 * @param artifact The artifact.
 * @returns The note's id, or null for anything stored elsewhere.
 */
export function noteIdOf(artifact: Pick<ArtifactFieldsFragment, 'location'>): string | null {
  return artifact.location.startsWith(NOTE_LOCATION) ? artifact.location.slice(NOTE_LOCATION.length) || null : null;
}

/** Said beside a client's artifact: nothing held it against what was done. */
export const UNCHECKED = 'Recorded by a client, not checked by a run';
/** Said beside a run's claim: its agent said so, and the run was not seen making it. */
export const CLAIMED = "The run's agent said so; the run was not seen making it";

/**
 * The artifacts that are someone's word rather than something a run was seen
 * to make, by source: the badge and the line under the label. A source not
 * listed was observed, and its badge is the source itself.
 */
const WORD_OF: Readonly<Record<string, { badge: string; note: string }>> = {
  client: { badge: 'unverified', note: UNCHECKED },
  declared: { badge: "agent's word", note: CLAIMED },
};

/**
 * What an artifact's todo is called, for a list that spans todos.
 *
 * @param artifact The artifact, with its todo when it still has one.
 * @returns The todo's title, marked when the todo has been deleted.
 */
export function todoLabelOf(
  artifact: Pick<ArtifactFieldsFragment, 'todoId' | 'todoTitle'> & { todo?: { title: string } | null },
): string {
  if (artifact.todo) {
    return artifact.todo.title;
  }
  return artifact.todoTitle ? `${artifact.todoTitle} (todo deleted)` : 'Todo deleted';
}

/**
 * One artifact: a note on the card as a way into the thread, anything else as
 * where it lives. Either can be taken off the board, which removes the link and
 * leaves what it points at wherever it was stored. One a client recorded, or
 * one a run's agent claimed without being seen making it, is marked as that
 * caller's word, not as something a run was seen to make.
 */
export function ArtifactRow({
  artifact,
  todoTitle,
  onOpenNote,
}: {
  artifact: ArtifactFieldsFragment;
  todoTitle?: string;
  onOpenNote?: (noteId: string) => void;
}) {
  const [deleteArtifact, { loading: removing }] = useMutation(DeleteArtifactDocument);
  const [error, setError] = useState<string | null>(null);
  const noteId = noteIdOf(artifact);
  const label = noteId ? artifact.title || 'A note' : artifact.title || artifact.location;

  async function remove() {
    setError(null);
    try {
      await deleteArtifact({
        variables: { id: artifact.id },
        update(cache) {
          cache.evict({ id: cache.identify({ __typename: 'Artifact', id: artifact.id }) });
          cache.gc();
        },
      });
    } catch (cause) {
      setError(describeError(cause));
    }
  }

  let body: ReactNode;
  if (noteId) {
    // A note is already on the card, so it is a way into the thread rather
    // than a location nobody can open.
    const where = [todoTitle, 'Note on the card'].filter(Boolean).join(' · ');
    body = (
      <Pressable
        role="link"
        aria-label={`${label}, ${where}`}
        disabled={!onOpenNote}
        onPress={() => onOpenNote?.(noteId)}
        className="min-w-0 flex-1 flex-row items-center gap-2 rounded-sm hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-active"
      >
        <MessageSquare className="h-4 w-4 text-foreground/60" />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={1} className="text-foreground text-sm">
            {label}
          </Text>
          <Text numberOfLines={1} className="text-foreground/60 text-xs">
            {where}
          </Text>
        </View>
      </Pressable>
    );
  } else {
    const word = WORD_OF[artifact.source];
    body = (
      <>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={1} className="text-foreground text-sm">
            {label}
          </Text>
          <Text numberOfLines={1} className="text-foreground/60 text-xs">
            {[todoTitle, artifact.title ? artifact.location : null, artifact.mediaType].filter(Boolean).join(' · ')}
          </Text>
          {word ? <Text className="text-foreground/60 text-xs italic">{word.note}</Text> : null}
        </View>
        <Badge variant="outline">{artifact.action}</Badge>
        {word ? <Badge variant="outline">{word.badge}</Badge> : <Badge variant="secondary">{artifact.source}</Badge>}
      </>
    );
  }

  return (
    <View className="gap-1 rounded-lg border border-foreground/10 px-3 py-2">
      <View className="flex-row items-center gap-2">
        {body}
        <Button
          variant="ghost"
          size="icon-sm"
          className="hover:text-negative"
          disabled={removing}
          aria-label={`Remove ${label} from the board`}
          onPress={remove}
          iconSlot={<Trash2 className="h-4 w-4" />}
        />
      </View>
      {error ? (
        <Text className="text-negative text-sm" aria-live="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

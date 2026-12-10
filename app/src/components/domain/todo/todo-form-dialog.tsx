import { useMutation } from '@apollo/client';
import { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { RunTodoButton } from '@/components/domain/ai/run-todo-button';
import { TodoRuns, useTodoRuns } from '@/components/domain/ai/todo-runs';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAi } from '@/lib/ai';
import { parseDate } from '@/lib/dates';
import { describeError } from '@/lib/errors';
import { UnsplitTodoDocument, UpdateTodoDocument } from '@/lib/graphql';
import { TodoHistory, TodoThread } from './todo-record';
import { fromGithub, type TodoSummary } from './types';

/**
 * Editing a todo, which until now was the one thing in Telos you could not do.
 *
 * Modelled on `ProjectFormDialog`, minus the create half: a todo is created by
 * the inline composer, which takes a title and nothing else, so this dialog only
 * ever edits. The fields here are the whole of what an edit may touch —
 * the lane, labels, dependencies and completion each have their own affordance
 * on the row, and each carries invariants a free-form form would have to
 * re-state.
 *
 * Beside the form, the todo's record: its notes thread and its history, each a
 * tab, loaded only when opened. "AI ignores this" is the one AI field, drawn
 * only while AI is on for the account and the project both, and sent whenever
 * it is on for the account — hidden, the field still holds the stored value, so
 * sending it changes nothing. With AI on for the project, a Runs tab shows what
 * the lanes' agents made of it too.
 *
 * A `DialogLayout`, so the title and the Save stay put and only the body
 * scrolls: a long thread or history would otherwise carry the whole dialog,
 * title first, off the top of the screen. The form's provider wraps the whole
 * dialog so the footer's Save can submit it.
 *
 * No `update` function, unusually for this app. The other todo mutations write
 * a cache updater because completing or deleting moves *other* rows — the
 * project's counts, the list's membership. An edit moves none: `Todo` is
 * normalized by id, so the mutation's own result settles the row in the list,
 * on the board, and in every "Blocked by …" line that names it.
 */
/** The dialog's tabs. `notes` is the one labelled Thread. */
export type TodoTab = 'details' | 'notes' | 'history' | 'runs';

export function TodoFormDialog({
  open,
  onOpenChange,
  todo,
  initialTab = 'details',
  focusNoteId = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  todo: TodoSummary;
  /** The tab it opens on: Thread, say, when opened from a note an agent left. */
  initialTab?: TodoTab;
  /** A note to mark in the thread. */
  focusNoteId?: string | null;
}) {
  const ai = useAi();
  const [tab, setTab] = useState<string>(initialTab);
  const [focusedNote, setFocusedNote] = useState<string | null>(focusNoteId);
  // Asked only while the account's AI is on: off, the schema has no runs. The
  // answer carries the project's switch, which decides the tab and the
  // "AI ignores this" checkbox. Until it arrives both read as off.
  const runsQuery = useTodoRuns(todo.id, { skip: !ai.on });
  const projectAi = ai.on && runsQuery.data?.todo?.project?.aiEnabled === true;
  const showRuns = projectAi;
  // Only what the todo itself rules out; the rest (no agent, blocked, being
  // worked) the server answers with a reason when asked.
  const canRun =
    todo.completedAt == null &&
    todo.splitAt == null &&
    todo.aiIgnored === false &&
    todo.lane != null &&
    !todo.lane.isDone;
  const [updateTodo, { error }] = useMutation(UpdateTodoDocument);
  // A todo from GitHub keeps its title and description there: shown, not sent, so a trimmed body is
  // never taken for a change the server would refuse.
  const pulled = fromGithub(todo);
  // The todo as the form holds it, and so the form's defaults as well as what
  // it resets to. Both matter: TanStack re-applies `defaultValues` whenever they
  // change on a render of an untouched form, so blank literals here would wipe
  // the reset below the moment anything re-rendered the dialog — `useAi`
  // answering, say.
  const initial = useMemo(
    () => ({
      title: todo.title,
      notes: todo.notes ?? '',
      acceptance: todo.acceptance ?? '',
      dueAt: parseDate(todo.dueAt) ?? null,
      aiIgnored: todo.aiIgnored,
    }),
    [todo],
  );
  const form = useAppForm({
    defaultValues: initial,
    onSubmit: ({ value }) => save(value),
  });

  // Reset from the todo each time it opens, not on mount: the dialog outlives a
  // cancel, so a reopened form must show what is stored rather than what was
  // last typed and abandoned.
  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setFocusedNote(focusNoteId);
    form.reset(initial);
  }, [open, initial, form, initialTab, focusNoteId]);

  async function save(value: {
    title: string;
    notes: string;
    acceptance: string;
    dueAt: Date | null;
    aiIgnored: boolean;
  }) {
    // Empty means absent: the columns are nullable precisely so that "no notes"
    // and "an empty note" cannot be two different stored states.
    const orNull = (text: string) => (text.trim() === '' ? null : text.trim());
    const set = {
      ...(pulled ? {} : { title: value.title.trim(), notes: orNull(value.notes) }),
      acceptance: orNull(value.acceptance),
      dueAt: value.dueAt ? value.dueAt.toISOString() : null,
      // Only while the account's AI is on: off, the flag is not this form's to
      // change. With the project's off the checkbox is hidden, and this is the
      // value it was opened with.
      ...(ai.on ? { aiIgnored: value.aiIgnored } : {}),
    };

    try {
      await updateTodo({
        variables: { id: todo.id, set },
        optimisticResponse: {
          updateTodo: {
            __typename: 'Todo',
            id: todo.id,
            title: todo.title,
            notes: todo.notes,
            aiIgnored: todo.aiIgnored,
            ...set,
          },
        },
      });
    } catch {
      // The mutation rejects as well as setting `error`, so an uncaught await
      // here is both an unhandled rejection and a dialog that stays open with
      // no explanation of why. Stay open — deliberately — but say so: what was
      // typed is still in the fields, ready to send again.
      return;
    }
    onOpenChange(false);
  }

  const details = tab === 'details';

  return (
    <form.AppForm>
      <DialogLayout
        open={open}
        onOpenChange={onOpenChange}
        size="lg"
        title="Edit todo"
        description="Its lane, labels and dependencies are set from the row itself, where the rules about them live."
        hasUnsavedChanges={() => !form.state.isDefaultValue}
        footerSlot={
          details && error ? (
            <Text role="alert" className="text-sm text-negative">
              {describeError(error)}
            </Text>
          ) : null
        }
        footerActionsSlot={(close) =>
          details ? (
            <>
              <Button variant="outline" onPress={close} content="Cancel" />
              <form.SubmitButton isEdit editLabel="Save" />
            </>
          ) : null
        }
        contentSlot={
          <Tabs value={tab} onValueChange={setTab} className="gap-4">
            <TabsList aria-label="Todo" className="self-start">
              <TabsTrigger value="details">Details</TabsTrigger>
              <TabsTrigger value="notes">Thread</TabsTrigger>
              <TabsTrigger value="history">History</TabsTrigger>
              {showRuns ? <TabsTrigger value="runs">Runs</TabsTrigger> : null}
            </TabsList>
            <TabsContent value="details" className="gap-4">
              {todo.splitAt ? <SplitLine todo={todo} /> : null}
              <Form className="gap-4">
                <form.AppField
                  name="title"
                  validators={{ onChange: ({ value }) => (value.trim() === '' ? 'A todo needs a title.' : undefined) }}
                >
                  {(field) => (
                    <field.InputField
                      label="Title"
                      autoFocus={!pulled}
                      placeholder="Replace the tap"
                      disabled={pulled}
                      description={pulled ? 'From GitHub, where it is changed.' : undefined}
                    />
                  )}
                </form.AppField>
                <form.AppField name="notes">
                  {(field) => (
                    <field.TextAreaField
                      label="Description"
                      placeholder="Optional."
                      disabled={pulled}
                      description={pulled ? 'The issue’s body, from GitHub, where it is changed.' : undefined}
                    />
                  )}
                </form.AppField>
                <form.AppField name="acceptance">
                  {(field) => (
                    <field.TextAreaField label="Acceptance criteria" placeholder="Optional. What done looks like." />
                  )}
                </form.AppField>
                {/* Date only: a picked day is committed at local midnight, so the day
                  the reader chose is the day they get back in their own zone. Clear
                  saves `null`, never the epoch, which is the path the server-side
                  scalar override exists to keep honest. */}
                <form.AppField name="dueAt">
                  {(field) => (
                    <field.DateTimeField
                      label="Due"
                      mode="date"
                      placeholder="No due date"
                      clearable
                      description="Clear it from the calendar for no due date."
                    />
                  )}
                </form.AppField>
                {projectAi ? (
                  <form.AppField name="aiIgnored">
                    {(field) => (
                      <field.CheckboxField
                        label="AI ignores this"
                        description="No agent picks it up, and AI clients cannot read it."
                      />
                    )}
                  </form.AppField>
                ) : null}
              </Form>
            </TabsContent>
            <TabsContent value="notes">
              <TodoThread todoId={todo.id} focusNoteId={focusedNote} />
            </TabsContent>
            <TabsContent value="history">
              <TodoHistory todoId={todo.id} runs={showRuns ? runsQuery.data?.todo?.runs : undefined} />
            </TabsContent>
            {showRuns ? (
              <TabsContent value="runs" className="gap-4">
                {canRun ? <RunTodoButton todoId={todo.id} title={todo.title} /> : null}
                <TodoRuns
                  todoId={todo.id}
                  onOpenNote={(noteId) => {
                    setFocusedNote(noteId);
                    setTab('notes');
                  }}
                />
              </TabsContent>
            ) : null}
          </Tabs>
        }
      />
    </form.AppForm>
  );
}

/**
 * What an umbrella is waiting on, and the way out: unsplit, it is an ordinary
 * todo again that can be worked or completed by itself.
 */
function SplitLine({ todo }: { todo: TodoSummary }) {
  const [unsplit, { loading, error }] = useMutation(UnsplitTodoDocument);
  return (
    <View className="gap-2 rounded-lg border border-foreground/10 px-3 py-2.5">
      <View className="flex-row flex-wrap items-center gap-2">
        <Text className="min-w-0 flex-1 text-foreground/80 text-sm tabular-nums">
          Split into pieces: {todo.donePieceCount} of {todo.pieceCount} done. It completes when they all are.
        </Text>
        <Button
          variant="outline"
          size="sm"
          disabled={loading}
          onPress={() => unsplit({ variables: { id: todo.id } }).catch(() => undefined)}
          content="Unsplit"
        />
      </View>
      {error ? (
        <Text role="alert" className="text-sm text-negative">
          {describeError(error)}
        </Text>
      ) : null}
    </View>
  );
}

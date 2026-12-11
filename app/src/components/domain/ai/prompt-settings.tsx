import { useMutation, useQuery } from '@apollo/client';
import { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import type { PromptFieldsFragment } from '@/__generated__/graphql';
import { useAppForm } from '@/components/app-form';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { DialogLayout } from '@/components/dialog-layout';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { FileText, Pencil, Plus, Trash2 } from '@/components/ui/icons';
import { LoadState } from '@/components/ui/load-failure';
import { describeError } from '@/lib/errors';
import {
  BasePromptDocument,
  CreatePromptDocument,
  DeletePromptDocument,
  PromptLanesDocument,
  PromptsDocument,
  SetBasePromptDocument,
  UpdatePromptDocument,
} from '@/lib/graphql';
import { newId } from '@/lib/ids';

// What a run is told, apart from the todo itself, is four layers: the
// account's base prompt, the project's description, the project's prompt, and
// the lane's prompt, appended last. The project's two are in the project's
// form; the other two are here. Both are a person's alone: AI can read what it
// is told, never write it.

type PromptRow = PromptFieldsFragment;

/**
 * What the base prompt's box stores: blank, or the default as it stands, is
 * null, so the account follows the default, and a later change to it, rather
 * than a copy frozen on the day it was saved.
 *
 * @param text - What was typed.
 * @param fallback - The built-in default.
 * @returns The text to store, or null for the default.
 */
export function storedBasePrompt(text: string, fallback: string): string | null {
  const trimmed = text.trim();
  return trimmed === '' || trimmed === fallback.trim() ? null : trimmed;
}

/** The Prompts tab: the base prompt every run is told first, then the lanes' prompts. */
export function PromptSettings() {
  return (
    <View className="gap-6">
      <BasePromptForm />
      <PromptManager />
    </View>
  );
}

/**
 * The account's base prompt: the top of every run's system prompt, before the
 * project's layers and the lane's prompt, which is appended to it. Null is the
 * built-in default, shown in the box, so there is always something to read and
 * edit from; Reset goes back to it.
 */
export function BasePromptForm() {
  const query = useQuery(BasePromptDocument);
  const user = query.data?.users[0];
  const fallback = query.data?.defaultBasePrompt ?? '';
  const own = user?.basePrompt ?? null;
  const [setBasePrompt, { loading: resetting }] = useMutation(SetBasePromptDocument);
  const [failure, setFailure] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const initial = useMemo(() => ({ prompt: own ?? fallback }), [own, fallback]);
  const form = useAppForm({
    defaultValues: initial,
    onSubmit: async ({ value }) => save(storedBasePrompt(value.prompt, fallback)),
  });

  // A save, or a reset, replaces what the box started from.
  useEffect(() => {
    form.reset(initial);
  }, [initial, form]);

  async function save(prompt: string | null) {
    setFailure(null);
    setSaved(false);
    try {
      await setBasePrompt({ variables: { prompt } });
      setSaved(true);
    } catch (error) {
      // Said beside the buttons; what was typed stays.
      setFailure(error);
    }
  }

  return (
    <CardLayout
      level={2}
      title="Base prompt"
      description="The top of every run’s prompt. Then come the project’s description and prompt, and last the lane’s prompt. Clear it, or reset it, to go back to the default."
      contentSlot={
        <View className="gap-4">
          <LoadState query={query} what="your base prompt" count={user ? 1 : 0} />
          {user ? (
            <form.AppForm>
              <Form className="gap-3">
                <form.AppField name="prompt">
                  {(field) => (
                    <field.TextAreaField
                      label="Base prompt"
                      description={own === null ? 'The default.' : 'Your own, in place of the default.'}
                      rows={6}
                      maxRows={20}
                    />
                  )}
                </form.AppField>
                <View className="flex-row flex-wrap items-center justify-end gap-3">
                  {failure ? (
                    <Text className="flex-1 text-negative text-sm" aria-live="polite">
                      {describeError(failure)}
                    </Text>
                  ) : saved ? (
                    <Text className="flex-1 text-foreground/60 text-sm" aria-live="polite">
                      Saved.
                    </Text>
                  ) : null}
                  <ConfirmButton
                    variant="outline"
                    size="sm"
                    disabled={own === null || resetting}
                    hint={own === null ? 'Already the default' : undefined}
                    title="Reset to the default?"
                    description="Your own base prompt is replaced by the default. This cannot be undone."
                    confirmLabel="Reset"
                    onConfirm={() => save(null)}
                    content="Reset to default"
                  />
                  <form.SubmitButton isEdit editLabel="Save" requireChanges aria-label="Save base prompt" />
                </View>
              </Form>
            </form.AppForm>
          ) : null}
        </View>
      }
    />
  );
}

/**
 * How many of the account's lanes run with a prompt.
 *
 * @param promptId - The prompt.
 * @param lanes - The account's lanes, empty while they load.
 * @returns The count.
 */
function usersOf(promptId: string, lanes: readonly { promptId?: string | null }[]): number {
  return lanes.filter((lane) => lane.promptId === promptId).length;
}

/**
 * What deleting a prompt does, said before it is done.
 *
 * @param uses - How many lanes use it.
 * @returns The sentence.
 */
export function deletePromptText(uses: number): string {
  if (uses === 0) return 'No lane uses it. This cannot be undone.';
  const lanes = uses === 1 ? '1 lane uses it and is' : `${uses} lanes use it and are`;
  return `${lanes} left with no prompt, and its todos are no longer worked until it is given another. This cannot be undone.`;
}

/**
 * The account's prompts: what a lane's runs are told about their job. Every account
 * starts with a Planner, a Reviewer and a Worker, and they are edited and
 * deleted like any other.
 */
export function PromptManager() {
  const query = useQuery(PromptsDocument);
  const lanes = useQuery(PromptLanesDocument).data?.lanes ?? [];
  const [editing, setEditing] = useState<{ prompt: PromptRow | null } | null>(null);
  // Its lanes lose it, so they are read again.
  const [deletePrompt] = useMutation(DeletePromptDocument, { refetchQueries: [PromptsDocument, PromptLanesDocument] });
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const prompts = query.data?.prompts ?? [];

  async function confirmDelete(prompt: PromptRow) {
    setDeleteError(null);
    try {
      await deletePrompt({ variables: { id: prompt.id } });
    } catch (cause) {
      setDeleteError(describeError(cause));
    }
  }

  return (
    <CardLayout
      level={2}
      title="Prompts"
      description="What a lane’s runs are told about their job, after your base prompt. Each lane picks one, from its menu on the board; edit one here and every lane using it gets the new text from its next run."
      actionSlot={
        <Button
          variant="positive"
          size="sm"
          onPress={() => setEditing({ prompt: null })}
          iconSlot={<Plus className="h-4 w-4" />}
          content="New prompt"
        />
      }
      contentSlot={
        <View className="gap-4">
          {deleteError ? (
            <Text className="text-negative text-sm" aria-live="polite">
              {deleteError}
            </Text>
          ) : null}
          <LoadState
            query={query}
            what="your prompts"
            count={prompts.length}
            emptySlot={
              <EmptyState
                compact
                iconSlot={<FileText />}
                title="No prompts. A prompt says what a lane’s job is: write one, then pick it for a lane."
              />
            }
          />
          <List
            label="Prompts"
            contentSlot={prompts.map((prompt) => {
              const uses = usersOf(prompt.id, lanes);
              return (
                <ListItem
                  key={prompt.id}
                  title={prompt.name}
                  description={prompt.body.trim().split('\n')[0] || 'Empty'}
                  meta={
                    <Badge variant={uses ? 'secondary' : 'outline'}>{uses === 1 ? '1 lane' : `${uses} lanes`}</Badge>
                  }
                  actionSlot={
                    <>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Edit ${prompt.name}`}
                        onPress={() => setEditing({ prompt })}
                        iconSlot={<Pencil className="h-4 w-4" />}
                      />
                      <ConfirmButton
                        variant="ghost"
                        size="icon-sm"
                        className="hover:text-negative"
                        aria-label={`Delete ${prompt.name}`}
                        title={`Delete “${prompt.name}”?`}
                        description={deletePromptText(uses)}
                        confirmLabel="Delete"
                        onConfirm={() => confirmDelete(prompt)}
                        iconSlot={<Trash2 className="h-4 w-4" />}
                      />
                    </>
                  }
                />
              );
            })}
          />
          {/* Keyed so switching from one prompt to another starts a fresh form. */}
          {editing ? (
            <PromptFormDialog
              key={editing.prompt?.id ?? 'new'}
              open
              onOpenChange={(open) => !open && setEditing(null)}
              prompt={editing.prompt}
              taken={prompts.filter((other) => other.id !== editing.prompt?.id).map((other) => other.name)}
            />
          ) : null}
        </View>
      }
    />
  );
}

/**
 * Writing a prompt, or rewriting one. A name is unique in the account, so the
 * lane's list never shows two of one name.
 */
export function PromptFormDialog({
  open,
  onOpenChange,
  prompt,
  taken,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  prompt: PromptRow | null;
  /** The names the account's other prompts have. */
  taken: readonly string[];
}) {
  const isEdit = prompt !== null;
  const [createPrompt, createState] = useMutation(CreatePromptDocument, { refetchQueries: [PromptsDocument] });
  const [updatePrompt, updateState] = useMutation(UpdatePromptDocument);
  const error = createState.error ?? updateState.error;
  const form = useAppForm({
    defaultValues: { name: prompt?.name ?? '', body: prompt?.body ?? '' },
    onSubmit: ({ value }) => save({ name: value.name.trim(), body: value.body.trim() }),
  });

  async function save(values: { name: string; body: string }) {
    try {
      if (prompt) await updatePrompt({ variables: { id: prompt.id, set: values } });
      else await createPrompt({ variables: { values: { id: newId(), ...values } } });
    } catch {
      // `error` says why, beside the buttons; what was typed stays.
      return;
    }
    onOpenChange(false);
  }

  const lowerTaken = taken.map((name) => name.toLowerCase());
  return (
    <form.AppForm>
      <DialogLayout
        open={open}
        onOpenChange={onOpenChange}
        title={isEdit ? `Edit ${prompt.name}` : 'New prompt'}
        description="What a lane using it tells its runs about their job: who they are, what to do with a todo, and how the reply should end."
        size="lg"
        hasUnsavedChanges={() => !form.state.isDefaultValue}
        footerSlot={
          error ? (
            <Text role="alert" className="text-negative text-sm">
              {describeError(error)}
            </Text>
          ) : null
        }
        footerActionsSlot={(close) => (
          <>
            <Button variant="outline" onPress={close} content="Cancel" />
            <form.SubmitButton isEdit={isEdit} createLabel="Create prompt" editLabel="Save" requireChanges={isEdit} />
          </>
        )}
        contentSlot={
          <Form className="gap-4">
            <form.AppField
              name="name"
              validators={{
                onChange: ({ value }) => {
                  const name = value.trim();
                  if (!name) return 'A prompt needs a name.';
                  return lowerTaken.includes(name.toLowerCase()) ? 'Another prompt has that name.' : undefined;
                },
              }}
            >
              {(field) => <field.InputField label="Name" autoFocus placeholder="Reviewer" />}
            </form.AppField>
            <form.AppField
              name="body"
              validators={{ onChange: ({ value }) => (value.trim() ? undefined : 'A prompt needs some text.') }}
            >
              {(field) => <field.TextAreaField label="Prompt" rows={12} maxRows={30} />}
            </form.AppField>
          </Form>
        }
      />
    </form.AppForm>
  );
}

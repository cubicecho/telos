import { useMutation } from '@apollo/client';
import { useEffect, useMemo } from 'react';
import { Text } from 'react-native';
import type { LaneAiFieldsFragment } from '@/__generated__/graphql';
import { useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import type { LaneSummary } from '@/components/domain/lane/lane-badge';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { numberRule } from '@/lib/ai-config';
import { describeError } from '@/lib/errors';
import { UpdateLaneAiDocument } from '@/lib/graphql';

/** "No prompt" and "stay here", as a select can hold them: radix refuses an empty value. */
const NONE = 'none';

/** "Archive it" among the lanes a success can send a todo to: one answer, never both. */
const ARCHIVE = 'archive';

/** A new lane works one todo at a time. */
const DEFAULT_WIP_LIMIT = 1;

/** A new lane tries a todo three times before leaving it for a person. */
const DEFAULT_MAX_ATTEMPTS = 3;

export interface LanePromptChoice {
  id: string;
  name: string;
}

export interface LanePromptDraft {
  promptId: string;
  /** A lane's id, `ARCHIVE` or `NONE`. */
  onSuccess: string;
  onFailureLaneId: string;
  wipLimit: string;
  maxAttempts: string;
}

/**
 * Reads a lane's prompt and routes into what the form holds.
 *
 * @param lane - The lane's AI settings, or null before they load.
 * @returns The form's values.
 */
export function toDraft(lane: LaneAiFieldsFragment | null): LanePromptDraft {
  return {
    promptId: lane?.promptId ?? NONE,
    onSuccess: lane?.archiveOnSuccess ? ARCHIVE : (lane?.onSuccessLaneId ?? NONE),
    onFailureLaneId: lane?.onFailureLaneId ?? NONE,
    wipLimit: String(lane?.wipLimit ?? DEFAULT_WIP_LIMIT),
    maxAttempts: String(lane?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS),
  };
}

const orNone = (value: string) => (value === NONE ? null : value);

/**
 * Turns the form's values into the lane columns to write. Archiving and the
 * success route are written together, so choosing one always clears the other.
 *
 * @param value - The form's values.
 * @returns The columns for `updateLane`.
 */
export function toLaneAiSet(value: LanePromptDraft) {
  const archives = value.onSuccess === ARCHIVE;
  return {
    promptId: orNone(value.promptId),
    onSuccessLaneId: archives ? null : orNone(value.onSuccess),
    archiveOnSuccess: archives,
    onFailureLaneId: orNone(value.onFailureLaneId),
    wipLimit: Number(value.wipLimit),
    maxAttempts: Number(value.maxAttempts),
  };
}

/**
 * A lane's prompt: what each run of a todo that arrives in the lane is told to
 * do, appended to the base prompt, and where the todo goes when its run
 * succeeds or fails. Every run uses the account's AI config.
 *
 * No prompt means an ordinary lane. The other settings are kept when the
 * prompt is taken away, so putting one back restores the lane as it was.
 */
export function LanePromptDialog({
  open,
  onOpenChange,
  lane,
  lanes,
  settings,
  prompts,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lane: LaneSummary;
  lanes: readonly LaneSummary[];
  settings: LaneAiFieldsFragment | null;
  prompts: readonly LanePromptChoice[];
}) {
  const [updateLane, { error }] = useMutation(UpdateLaneAiDocument);
  const initial = useMemo(() => toDraft(settings), [settings]);
  const form = useAppForm({
    defaultValues: initial,
    onSubmit: ({ value }) => save(value),
  });

  useEffect(() => {
    if (open) {
      form.reset(initial);
    }
  }, [open, initial, form]);

  async function save(value: LanePromptDraft) {
    try {
      await updateLane({ variables: { id: lane.id, set: toLaneAiSet(value) } });
    } catch {
      return;
    }
    onOpenChange(false);
  }

  const promptOptions = [
    { value: NONE, label: 'None — an ordinary lane' },
    ...prompts.map((prompt) => ({ value: prompt.id, label: prompt.name })),
  ];
  const otherLanes = lanes.filter((row) => row.id !== lane.id).map((row) => ({ value: row.id, label: row.name }));
  const failureOptions = [{ value: NONE, label: 'Stay here' }, ...otherLanes];
  const successOptions = [
    { value: NONE, label: 'Stay here' },
    { value: ARCHIVE, label: 'Archive it — done, and off the board' },
    ...otherLanes.map((row) => ({ ...row, label: `Move to ${row.label}` })),
  ];

  return (
    <form.AppForm>
      <DialogLayout
        open={open}
        onOpenChange={onOpenChange}
        title={`${lane.name}’s prompt`}
        description="Each todo that arrives here is worked with this prompt, after your base prompt, then sent on."
        size="md"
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
            <form.SubmitButton isEdit editLabel="Save" />
          </>
        )}
        contentSlot={
          <Form className="gap-4">
            <form.AppField name="promptId">
              {(field) => <field.SelectField label="Prompt" options={promptOptions} />}
            </form.AppField>
            {prompts.length === 0 ? (
              <Text className="text-foreground/60 text-xs">Add a prompt in Settings → Prompts first.</Text>
            ) : null}
            <form.Subscribe selector={(state) => state.values.promptId}>
              {(promptId) =>
                promptId === NONE ? null : (
                  <>
                    <form.AppField name="onSuccess">
                      {(field) => <field.SelectField label="On success" options={successOptions} />}
                    </form.AppField>
                    <form.AppField name="onFailureLaneId">
                      {(field) => <field.SelectField label="On failure, move to" options={failureOptions} />}
                    </form.AppField>
                    <form.AppField name="wipLimit" validators={{ onChange: numberRule({ min: 1, required: true }) }}>
                      {(field) => <field.InputField label="Work at once (WIP limit)" inputMode="numeric" />}
                    </form.AppField>
                    <form.AppField name="maxAttempts" validators={{ onChange: numberRule({ min: 0, required: true }) }}>
                      {(field) => <field.InputField label="Attempts before leaving it for you" inputMode="numeric" />}
                    </form.AppField>
                  </>
                )
              }
            </form.Subscribe>
          </Form>
        }
      />
    </form.AppForm>
  );
}

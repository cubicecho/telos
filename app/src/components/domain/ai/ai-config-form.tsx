import { useMutation, useQuery } from '@apollo/client';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import type { AiConfigFieldsFragment } from '@/__generated__/graphql';
import { useAppForm } from '@/components/app-form';
import { CardLayout } from '@/components/card-layout';
import { Collapsible } from '@/components/collapsible';
import { DialogLayout } from '@/components/dialog-layout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FieldRow, Form } from '@/components/ui/form';
import { LoadState } from '@/components/ui/load-failure';
import {
  type ConfigDraft,
  type ConfigGroup,
  fromConfigDraft,
  groupSummary,
  groupsInError,
  type LayerDraft,
  layerHints,
  remoteModel,
  toConfigDraft,
} from '@/lib/ai-config';
import { describeError } from '@/lib/errors';
import { AiConfigDocument, SetAiConfigApiKeyDocument, SetAiConfigDocument } from '@/lib/graphql';
import {
  BASE_URL_HELP,
  type EndpointModel,
  EndpointStatus,
  ModelField,
  remoteAgentOfPick,
  useEndpointModels,
} from './endpoint-fields';
import { McpServerPicker } from './mcp-server-picker';
import {
  DISCOVERY_HELP,
  discoveryOptions,
  EFFORT_HELP,
  effortOptions,
  type NumberGroup,
  numbersIn,
  REMOTE_AGENT_FIELDS,
  REMOTE_AGENT_HELP,
  REMOTE_ITERATIONS_HELP,
  REPLAY_HELP,
  replayOptions,
} from './model-settings-fields';
import { RunToolsPicker } from './run-tools-picker';

/** The form's values: the config, and a key typed for it, which is saved on its own. */
type ConfigFormValues = ConfigDraft & { apiKey: string };

/**
 * The account's AI config: the one model every run uses, and what runs may
 * reach. Endpoint first: its models are listed from it, to pick from. A field
 * left blank falls to agent-core's own default, which its placeholder shows.
 * What a run is asked to do is its lane's prompt, kept in the Prompts tab.
 *
 * The key is write-only and is sent only to this endpoint. Blank keeps what is
 * stored; clearing it is the key dialog's job.
 */
export function AiConfigForm() {
  const query = useQuery(AiConfigDocument);
  const config = query.data?.aiConfig;
  const [keying, setKeying] = useState(false);

  return (
    <CardLayout
      level={2}
      title="AI config"
      description="The model every run uses, and what runs may reach. A blank field is the built-in default; zero is a value."
      descriptionPlacement="popover"
      actionSlot={
        config ? (
          <View className="flex-row items-center gap-2">
            <Badge variant={config.hasApiKey ? 'secondary' : 'outline'}>
              {config.hasApiKey ? 'Key set' : 'No key'}
            </Badge>
            <Button
              variant="outline"
              size="sm"
              onPress={() => setKeying(true)}
              content={config.hasApiKey ? 'Replace key' : 'Set key'}
            />
          </View>
        ) : null
      }
      contentSlot={
        <View className="gap-4">
          <LoadState query={query} what="your AI config" count={config ? 1 : 0} />
          {config ? <ConfigFields config={config} /> : null}
          {keying && config ? <ConfigKeyDialog open onOpenChange={setKeying} hasApiKey={config.hasApiKey} /> : null}
        </View>
      }
    />
  );
}

/**
 * The config's fields, mounted only once it has loaded: the form starts from
 * what is stored, so a model field never sees the stored model arrive as a
 * change, which would read as a pick and reset whether it is a remote agent.
 */
function ConfigFields({ config }: { config: AiConfigFieldsFragment }) {
  const [setConfig, { error }] = useMutation(SetAiConfigDocument);
  const [setKey, keyState] = useMutation(SetAiConfigApiKeyDocument);
  const [saved, setSaved] = useState(false);
  const hints = layerHints(config.builtIn);
  const endpoint = useEndpointModels();
  const initial = useMemo<ConfigFormValues>(() => ({ ...toConfigDraft(config), apiKey: '' }), [config]);
  const form = useAppForm({
    defaultValues: initial,
    onSubmit: ({ value }) => save(value),
  });

  useEffect(() => {
    form.reset(initial);
  }, [initial, form]);

  const askModels = (force = false) => endpoint.ask(form.getFieldValue('baseUrl'), form.getFieldValue('apiKey'), force);

  // The stored endpoint's models are listed as soon as it is known.
  const storedBaseUrl = config.baseUrl;
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked once the stored endpoint is known
  useEffect(() => {
    if (storedBaseUrl) askModels();
  }, [storedBaseUrl]);

  async function save({ apiKey, ...value }: ConfigFormValues) {
    setSaved(false);
    try {
      await setConfig({ variables: { values: fromConfigDraft(value) } });
      if (apiKey.trim()) {
        await setKey({ variables: { apiKey: apiKey.trim() } });
        form.setFieldValue('apiKey', '');
      }
    } catch {
      // `error` says why, beside the button; what was typed stays.
      return;
    }
    setSaved(true);
  }

  const failure = error ?? keyState.error;
  const [opened, setOpened] = useState<ReadonlySet<ConfigGroup>>(new Set());
  const toggle = (group: ConfigGroup, open: boolean) =>
    setOpened((current) => {
      const next = new Set(current);
      if (open) next.add(group);
      else next.delete(group);
      return next;
    });

  /** The numbers in a group, side by side while there is room. */
  const numbers = (group: NumberGroup, isOwnedRemotely: (name: keyof LayerDraft) => boolean) =>
    numbersIn(group).map((spec) => (
      <form.AppField key={spec.name} name={spec.name} validators={{ onChange: spec.rule }}>
        {(field) => (
          <field.InputField
            label={spec.label}
            inputMode={spec.inputMode}
            placeholder={hints[spec.name]}
            disabled={isOwnedRemotely(spec.name)}
          />
        )}
      </form.AppField>
    ));
  /**
   * Takes what the model's entry says: whether it is a remote agent,
   * null with no model, and its context length, which a remote agent's card
   * states and any other only fills where none is typed.
   */
  const pickModel = (model: EndpointModel | null, value: string) => {
    const remoteAgent = remoteAgentOfPick(model, value);
    // Told on every keystroke of a typed model, so it writes only a change.
    if (form.getFieldValue('remoteAgent') !== remoteAgent) {
      form.setFieldValue('remoteAgent', remoteAgent);
    }
    const keepsTypedLength = remoteAgent !== true && form.getFieldValue('contextLength').trim() !== '';
    if (model?.contextLength && keepsTypedLength === false) {
      form.setFieldValue('contextLength', String(model.contextLength));
    }
  };

  return (
    <form.AppForm>
      {/* The remote agent's model or null, and the groups holding a field that is in error. */}
      <form.Subscribe
        selector={(state) => ({
          runsRemote: remoteModel(state.values),
          values: state.values,
          erring: groupsInError(state.fieldMeta),
        })}
      >
        {({ runsRemote, values, erring }) => {
          const isRemote = runsRemote !== null;
          const isOwnedRemotely = (name: keyof LayerDraft) => isRemote && REMOTE_AGENT_FIELDS.has(name);
          const card = endpoint.models?.find((entry) => entry.id === runsRemote);
          // A group with a field in error opens, so the error is never folded away.
          const group = (name: ConfigGroup, title: string, contentSlot: ReactNode) => (
            <Collapsible
              title={title}
              description={groupSummary(values, name)}
              open={opened.has(name) || erring.has(name)}
              onOpenChange={(open) => toggle(name, open)}
              contentSlot={<View className="gap-4">{contentSlot}</View>}
            />
          );
          return (
            <Form className="gap-6">
              <View className="gap-4">
                <FieldRow
                  contentSlot={
                    <>
                      <form.AppField name="baseUrl" listeners={{ onBlur: () => askModels() }}>
                        {(field) => (
                          <field.InputField
                            label="Base URL"
                            type="url"
                            placeholder="http://localhost:11434/v1"
                            description={BASE_URL_HELP}
                            descriptionPlacement="popover"
                          />
                        )}
                      </form.AppField>
                      <form.AppField name="apiKey" listeners={{ onBlur: () => askModels() }}>
                        {(field) => (
                          <field.PasswordField
                            label="API key"
                            placeholder={
                              config.hasApiKey ? 'Set: leave blank to keep it' : 'Optional. Ollama needs none.'
                            }
                          />
                        )}
                      </form.AppField>
                    </>
                  }
                />
                <form.Subscribe selector={(state) => state.values.baseUrl}>
                  {(baseUrl) => (
                    <EndpointStatus
                      endpoint={endpoint}
                      canLoad={Boolean(baseUrl.trim())}
                      onLoad={() => askModels(true)}
                    />
                  )}
                </form.Subscribe>
                <form.AppField name="model">
                  {() => (
                    <ModelField
                      label="Model"
                      models={endpoint.models}
                      blankLabel="None"
                      placeholder="qwen3:14b"
                      description={card?.description ?? undefined}
                      onPick={pickModel}
                    />
                  )}
                </form.AppField>
                {isRemote ? <Text className="text-foreground/60 text-sm">{REMOTE_AGENT_HELP}</Text> : null}
              </View>

              <View className="gap-4">
                {group(
                  'sampling',
                  'Sampling and reasoning',
                  <>
                    <FieldRow perRow={3} contentSlot={numbers('model', isOwnedRemotely)} />
                    <FieldRow
                      contentSlot={
                        <>
                          <form.AppField name="reasoningEffort">
                            {(field) => (
                              <field.SelectField
                                label="Reasoning effort"
                                options={effortOptions(hints.reasoningEffort, field.state.value)}
                                disabled={isOwnedRemotely('reasoningEffort')}
                                description={EFFORT_HELP}
                                descriptionPlacement="popover"
                              />
                            )}
                          </form.AppField>
                          <form.AppField name="reasoningReplay">
                            {(field) => (
                              <field.SelectField
                                label="Send thinking back"
                                options={replayOptions(hints.reasoningReplay)}
                                disabled={isOwnedRemotely('reasoningReplay')}
                                description={REPLAY_HELP}
                                descriptionPlacement="popover"
                              />
                            )}
                          </form.AppField>
                        </>
                      }
                    />
                  </>,
                )}
                {group(
                  'tools',
                  'Tools',
                  <>
                    {isRemote ? (
                      <Text className="text-foreground/60 text-sm">
                        A remote agent loads and picks from its tools itself. {REMOTE_ITERATIONS_HELP}
                      </Text>
                    ) : null}
                    <form.AppField name="mcpServerSlugs">
                      {(field) => (
                        <McpServerPicker slugs={field.state.value} onChange={(next) => field.handleChange(next)} />
                      )}
                    </form.AppField>
                    <form.AppField name="toolsOff">
                      {(field) => (
                        <RunToolsPicker toolsOff={field.state.value} onChange={(next) => field.handleChange(next)} />
                      )}
                    </form.AppField>
                    <FieldRow
                      perRow={3}
                      contentSlot={
                        <>
                          {numbers('tools', isOwnedRemotely)}
                          <form.AppField name="toolDiscovery">
                            {(field) => (
                              <field.SelectField
                                label="Tool discovery"
                                options={discoveryOptions(hints.toolDiscovery)}
                                disabled={isOwnedRemotely('toolDiscovery')}
                                description={DISCOVERY_HELP}
                                descriptionPlacement="popover"
                              />
                            )}
                          </form.AppField>
                          <form.AppField name="toolSelectModel">
                            {() => (
                              <ModelField
                                label="Tool selection model"
                                models={endpoint.models}
                                blankLabel="None"
                                placeholder={hints.toolSelectModel}
                                disabled={isOwnedRemotely('toolSelectModel')}
                              />
                            )}
                          </form.AppField>
                        </>
                      }
                    />
                  </>,
                )}
                {group('requests', 'Requests', <FieldRow contentSlot={numbers('requests', isOwnedRemotely)} />)}
              </View>

              <View className="flex-row items-center justify-end gap-3">
                {failure ? (
                  <Text className="flex-1 text-negative text-sm" aria-live="polite">
                    {describeError(failure)}
                  </Text>
                ) : saved ? (
                  <Text className="flex-1 text-foreground/60 text-sm" aria-live="polite">
                    Saved.
                  </Text>
                ) : null}
                <form.SubmitButton isEdit editLabel="Save AI config" />
              </View>
            </Form>
          );
        }}
      </form.Subscribe>
    </form.AppForm>
  );
}

/**
 * Setting, replacing or clearing the AI config's key. It is never read back, so
 * the dialog can only say whether one is stored.
 */
function ConfigKeyDialog({
  open,
  onOpenChange,
  hasApiKey,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hasApiKey: boolean;
}) {
  const [setKey, { error, loading }] = useMutation(SetAiConfigApiKeyDocument);
  const form = useAppForm({
    defaultValues: { apiKey: '' },
    onSubmit: ({ value }) => save(value.apiKey.trim()),
  });

  async function save(apiKey: string | null) {
    try {
      await setKey({ variables: { apiKey } });
    } catch {
      return;
    }
    onOpenChange(false);
  }

  return (
    <form.AppForm>
      <DialogLayout
        open={open}
        onOpenChange={onOpenChange}
        title="API key"
        description={
          hasApiKey
            ? "A key is set. A new one replaces it; it cannot be shown. It is sent only to the AI config's base URL."
            : "No key is set. It is sent only to the AI config's base URL."
        }
        size="sm"
        hasUnsavedChanges={() => !form.state.isDefaultValue}
        footerSlot={
          <>
            {hasApiKey ? (
              <Button
                variant="ghost"
                className="text-negative"
                disabled={loading}
                onPress={() => save(null)}
                content="Clear key"
              />
            ) : null}
            {error ? (
              <Text role="alert" className="text-negative text-sm">
                {describeError(error)}
              </Text>
            ) : null}
          </>
        }
        footerActionsSlot={(close) => (
          <>
            <Button variant="outline" onPress={close} content="Cancel" />
            <form.SubmitButton createLabel={hasApiKey ? 'Replace key' : 'Set key'} disabled={loading} />
          </>
        )}
        contentSlot={
          <Form className="gap-4">
            <form.AppField
              name="apiKey"
              validators={{ onChange: ({ value }) => (value.trim() === '' ? 'Paste a key, or cancel.' : undefined) }}
            >
              {(field) => <field.PasswordField label="API key" autoFocus />}
            </form.AppField>
          </Form>
        }
      />
    </form.AppForm>
  );
}

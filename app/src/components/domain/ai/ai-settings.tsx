import { useMutation } from '@apollo/client';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { CardLayout } from '@/components/card-layout';
import { SettingRow } from '@/components/setting-row';
import { Switch } from '@/components/ui/switch';
import { useAi } from '@/lib/ai';
import { describeError } from '@/lib/errors';
import { AiStateDocument, SetAiEnabledDocument, SetInstanceAiEnabledDocument } from '@/lib/graphql';
import { AiConfigForm } from './ai-config-form';
import { RunLimit } from './run-limit';
import { RunRetention } from './run-retention';

/**
 * The AI switches, with the instance's run limit (an admin's) and how long the
 * account keeps finished runs beside them, then the AI config every run uses.
 * The MCP servers runs reach, the prompts lanes give them and the API keys MCP
 * clients sign in with have tabs of their own, there only while AI is on.
 *
 * An admin sees the instance's switch first, whenever the server offers AI.
 * Everyone else sees this card only once the instance has AI on. Off at the
 * account, the account's switch is the one AI thing on the page — no keys, no
 * project switches, no chips anywhere else — and turning it off shuts every
 * key this account has out, without deleting them, so turning it back on is
 * not a round of re-issuing keys.
 */
export function AiSettings() {
  const ai = useAi();
  const [setAiEnabled, { loading }] = useMutation(SetAiEnabledDocument);
  // The instance's switch changes what every AI screen draws, and the answer is
  // `authConfig`, which has no id to update in place: ask again instead.
  const [setInstanceAiEnabled, { loading: instanceLoading }] = useMutation(SetInstanceAiEnabledDocument, {
    refetchQueries: [AiStateDocument],
    awaitRefetchQueries: true,
  });
  const [error, setError] = useState<string | null>(null);

  const adminSwitch = ai.admin && ai.available;
  if (!ai.settings) return null;

  async function toggleInstance(enabled: boolean) {
    setError(null);
    try {
      await setInstanceAiEnabled({ variables: { enabled } });
    } catch (cause) {
      setError(describeError(cause));
    }
  }

  async function toggle(enabled: boolean) {
    setError(null);
    try {
      await setAiEnabled({
        variables: { enabled },
        ...(ai.userId
          ? { optimisticResponse: { setAiEnabled: { __typename: 'User' as const, id: ai.userId, aiEnabled: enabled } } }
          : {}),
      });
    } catch (cause) {
      setError(describeError(cause));
    }
  }

  return (
    <>
      <CardLayout
        level={2}
        title="AI"
        description="Off unless you turn it on. Each project has its own switch as well."
        contentSlot={
          <View className="gap-4">
            {adminSwitch ? (
              <SettingRow
                title="AI on this instance"
                description="For everyone on this server; only admins see this. Turned off, no account can use AI, the MCP endpoint closes, and any run is stopped."
                descriptionPlacement="popover"
                actionSlot={
                  <Switch
                    checked={ai.instance}
                    onCheckedChange={toggleInstance}
                    disabled={instanceLoading}
                    accessibilityLabel="AI on this instance"
                  />
                }
              />
            ) : null}
            {ai.instance ? (
              <SettingRow
                title="Use AI on this account"
                description="Turned off, every API key stops working and nothing AI is shown; your todos, notes and history are untouched."
                descriptionPlacement="popover"
                actionSlot={
                  <Switch
                    checked={ai.account}
                    onCheckedChange={toggle}
                    disabled={loading}
                    accessibilityLabel="Use AI on this account"
                  />
                }
              />
            ) : null}
            {error ? (
              <Text className="text-negative text-sm" aria-live="polite">
                {error}
              </Text>
            ) : null}
            {ai.on && ai.admin ? <RunLimit /> : null}
            {ai.on ? <RunRetention /> : null}
          </View>
        }
      />
      {ai.on ? <AiConfigForm /> : null}
    </>
  );
}

import { useMutation, useQuery } from '@apollo/client';
import { Text, View } from 'react-native';
import { Combobox } from '@/components/combobox';
import { SettingRow } from '@/components/setting-row';
import { describeError } from '@/lib/errors';
import { InstanceRunLimitDocument, SetInstanceRunLimitDocument } from '@/lib/graphql';

// How many runs the instance works at once, across every runner, lane and
// account. The server reads it on every poll, so a change applies within one;
// lowering it stops nothing that is already running.

const CHOICES = [1, 2, 3, 4, 6, 8] as const;

export function RunLimit() {
  const query = useQuery(InstanceRunLimitDocument);
  const limit = query.data?.instanceRunLimit;
  const [setLimit, { loading, error }] = useMutation(SetInstanceRunLimitDocument, {
    update(cache, { data }) {
      if (data)
        cache.writeQuery({ query: InstanceRunLimitDocument, data: { instanceRunLimit: data.setInstanceRunLimit } });
    },
  });
  // A number set some other way than here still shows, as itself.
  const choices: readonly number[] =
    limit === undefined || CHOICES.some((choice) => choice === limit)
      ? CHOICES
      : [...CHOICES, limit].sort((a, b) => a - b);

  function choose(value: string) {
    const next = Number(value);
    if (!Number.isInteger(next) || next === limit) return;
    void setLimit({
      variables: { limit: next },
      optimisticResponse: { setInstanceRunLimit: next },
    }).catch(() => undefined);
  }

  return (
    <View className="gap-2">
      <SettingRow
        title="Runs at once"
        description="For everyone on this server. Each lane's limit applies under it; lowering it lets running work finish."
        descriptionPlacement="popover"
        actionSlot={({ titleId }) => (
          <Combobox
            aria-labelledby={titleId}
            className="w-24"
            options={choices.map((choice) => ({ value: String(choice), label: String(choice) }))}
            value={limit === undefined ? '' : String(limit)}
            onValueChange={choose}
            disabled={loading || limit === undefined}
          />
        )}
      />
      {query.error || error ? (
        <Text className="text-negative text-sm" aria-live="polite">
          {describeError(query.error ?? error)}
        </Text>
      ) : null}
    </View>
  );
}

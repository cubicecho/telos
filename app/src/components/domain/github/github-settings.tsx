import { useMutation, useQuery } from '@apollo/client';
import { useState } from 'react';
import { View } from 'react-native';
import { useAppForm } from '@/components/app-form';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { LoadError } from '@/components/load-state';
import { Alert } from '@/components/ui/alert';
import { Form } from '@/components/ui/form';
import { describeError } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { GithubConnectionDocument, RemoveGithubConnectionDocument, SetGithubTokenDocument } from '@/lib/graphql';

// A person's GitHub token, which every project of theirs that follows a GitHub project is pulled
// with. Classic only: GitHub's fine-grained tokens cannot read user-owned projects. The server checks
// the token with GitHub before keeping it, so a refusal here says what was wrong with it.

const REFETCH = { refetchQueries: [GithubConnectionDocument], awaitRefetchQueries: true };

/** Where to make one, with the scopes asked for already ticked. */
export const NEW_TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=project,repo&description=Telos';

/**
 * The paste-and-connect form, for a first token or one that replaces it.
 *
 * @param replacing Whether a token is kept already, which only changes the words.
 */
function GithubTokenForm({ replacing }: { replacing: boolean }) {
  const [setGithubToken] = useMutation(SetGithubTokenDocument, REFETCH);
  const [failure, setFailure] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: { token: '' },
    onSubmit: async ({ value, formApi }) => {
      setFailure(null);
      try {
        await setGithubToken({ variables: { token: value.token.trim() } });
        formApi.reset();
      } catch (cause) {
        setFailure(describeError(cause));
      }
    },
  });

  return (
    <form.AppForm>
      <Form className="gap-4">
        {failure === null ? null : <Alert variant="destructive" title="Could not connect" description={failure} />}
        <form.AppField
          name="token"
          validators={{ onChange: ({ value }) => (value.trim() === '' ? 'Paste a token.' : undefined) }}
        >
          {(field) => (
            <field.InputField
              label={replacing ? 'Replace the token' : 'Personal access token (classic)'}
              type="password"
              placeholder="ghp_…"
              description={`Make one at ${NEW_TOKEN_URL} with the project scope, and repo too for items from private repositories.`}
              autoCapitalize="none"
              autoCorrect={false}
            />
          )}
        </form.AppField>
        <form.SubmitButton
          createLabel={replacing ? 'Replace' : 'Connect'}
          loadingLabel={replacing ? 'Replacing…' : 'Connecting…'}
        />
      </Form>
    </form.AppForm>
  );
}

/**
 * Settings' GitHub card: who the kept token signs in as, whether it sees private repositories, a
 * Disconnect, and a field to paste a token into.
 */
export function GithubSettings() {
  const { data, error, refetch } = useQuery(GithubConnectionDocument);
  const [removeGithubConnection, { loading: removing }] = useMutation(RemoveGithubConnectionDocument, REFETCH);
  const [failure, setFailure] = useState<string | null>(null);

  if (data === undefined) {
    return error ? <LoadError compact error={error} what="your GitHub connection" onRetry={() => refetch()} /> : null;
  }
  const connection = data.githubConnection;

  async function disconnect() {
    setFailure(null);
    try {
      await removeGithubConnection();
    } catch (cause) {
      setFailure(describeError(cause));
    }
  }

  return (
    <CardLayout
      level={2}
      title="GitHub"
      description="A project can follow a GitHub project: its columns become lanes and its items todos, kept in step every few minutes. For now its board changes on GitHub only."
      contentSlot={
        <View className="gap-4">
          {failure === null ? null : <Alert variant="destructive" title="Could not disconnect" description={failure} />}
          {connection ? (
            <>
              <Alert
                variant="info"
                title={`Connected as ${connection.login}`}
                description={`Since ${formatDateTime(connection.connectedAt)}, with ${connection.scopes.join(', ') || 'no scopes'}.`}
              />
              {connection.seesPrivateRepos ? null : (
                <Alert
                  variant="warning"
                  title="Private repositories are hidden"
                  description="The token has no repo scope, so issues and pull requests from private repositories are left off the board."
                />
              )}
              <ConfirmButton
                className="self-start"
                size="sm"
                content="Disconnect"
                variant="destructive-outline"
                loading={removing}
                title="Disconnect GitHub?"
                description="The token is forgotten. Projects that follow GitHub keep what they have, and stop being kept in step until you connect again."
                confirmLabel="Disconnect"
                onConfirm={() => void disconnect()}
              />
            </>
          ) : null}
          <GithubTokenForm replacing={connection != null} />
        </View>
      }
    />
  );
}

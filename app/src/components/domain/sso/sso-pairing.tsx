import { useMutation, useQuery } from '@apollo/client';
import { useState } from 'react';
import { View } from 'react-native';
import { type SsoSetupQuery, SsoSource } from '@/__generated__/graphql';
import { useAppForm } from '@/components/app-form';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadError } from '@/components/load-state';
import { Alert } from '@/components/ui/alert';
import { Form } from '@/components/ui/form';
import { describeError } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { PairSsoDocument, SignInOptionsDocument, SsoSetupDocument, UnpairSsoDocument } from '@/lib/graphql';

// Pairing the instance with OIDC providers (heautou, or any that supports
// Dynamic Client Registration) by pasting the setup URL each gives you. The
// login page's buttons are `authConfig.ssoProviders`, so both queries are asked
// again after a change: neither answer has an id to update in place.

const REFETCH = { refetchQueries: [SsoSetupDocument, SignInOptionsDocument], awaitRefetchQueries: true };

/** What a provider with no name of its own is called. Matches the server's default. */
const UNNAMED = 'SSO';

/** What `ssoSetup` answers. */
export type SsoSetup = SsoSetupQuery['ssoSetup'];
/** One provider `ssoSetup` lists. */
type ProviderSetup = SsoSetup['providers'][number];

/**
 * Whether another provider can be paired beside the ones there are.
 *
 * @param setup What `ssoSetup` answered.
 * @returns True while fewer than `maxProviders` are paired. The environment's provider is not counted.
 */
export function hasRoomForProvider(setup: SsoSetup): boolean {
  const paired = setup.providers.filter((provider) => provider.source === SsoSource.Paired);
  return paired.length < setup.maxProviders;
}

/**
 * When pairing from the login page closes, on an instance nobody has signed up to, written out.
 *
 * @param endsAt `ssoSetup.setupWindowEndsAt`.
 */
export function setupWindowEnd(endsAt: SsoSetup['setupWindowEndsAt'] | undefined): string {
  return endsAt ? formatDateTime(endsAt) : 'a few minutes after it started';
}

/**
 * The paste-and-connect form. The server checks who may pair; this only asks.
 *
 * @param onPaired Called with the new provider's name once it is paired.
 */
export function PairSsoForm({ onPaired }: { onPaired?: ((name: string) => void) | undefined }) {
  const [pairSso] = useMutation(PairSsoDocument, REFETCH);
  const known = useQuery(SsoSetupDocument).data?.ssoSetup.providers ?? [];
  const [failure, setFailure] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: { setupUrl: '' },
    onSubmit: async ({ value, formApi }) => {
      setFailure(null);
      try {
        const { data } = await pairSso({ variables: { setupUrl: value.setupUrl.trim() } });
        formApi.reset();
        const knownIds = new Set(known.map((provider) => provider.providerId));
        const added = data?.pairSso.providers.find((provider) => !knownIds.has(provider.providerId));
        onPaired?.(added?.name ?? UNNAMED);
      } catch (cause) {
        setFailure(describeError(cause));
      }
    },
  });

  return (
    <form.AppForm>
      <Form className="gap-4">
        {failure === null ? null : <Alert variant="destructive" title="Could not pair" description={failure} />}
        <form.AppField
          name="setupUrl"
          validators={{ onChange: ({ value }) => (value.trim() === '' ? 'Paste the setup URL.' : undefined) }}
        >
          {(field) => (
            <field.InputField
              label="Setup URL"
              type="url"
              placeholder="https://id.example.com/oidc#setup=…"
              description="Your provider's admin makes this for Telos. It works once, and only for a short while. Anyone the provider vouches for can sign in as their address here."
              autoCapitalize="none"
              autoCorrect={false}
            />
          )}
        </form.AppField>
        <form.SubmitButton createLabel="Connect" loadingLabel="Connecting…" />
      </Form>
    </form.AppForm>
  );
}

/**
 * Where a provider came from and what it signs in through.
 *
 * @param provider One of `ssoSetup`'s providers.
 * @returns The row's description.
 */
function providerDetails(provider: ProviderSetup): string {
  const where = provider.issuer ?? 'An OpenID Connect provider';
  if (provider.source === SsoSource.Env) {
    return `${where}. Set by OIDC_ISSUER in the server's environment, so it is changed there. Its redirect URI is ${provider.redirectUri}.`;
  }
  return `${where}.`;
}

/**
 * Settings' sign-in card: the providers the login page offers, an Unpair for
 * each paired one, and a paste field to add another. A provider set in the
 * server's environment is listed but cannot be changed here.
 */
export function SsoSettings() {
  const { data, error, refetch } = useQuery(SsoSetupDocument);
  const [unpairSso] = useMutation(UnpairSsoDocument, REFETCH);
  const [unpairing, setUnpairing] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const setup = data?.ssoSetup;

  if (setup === undefined) {
    return error ? <LoadError compact error={error} what="the sign-in setup" onRetry={() => refetch()} /> : null;
  }
  const hasRoom = hasRoomForProvider(setup);

  async function unpair(providerId: string) {
    setFailure(null);
    setUnpairing(providerId);
    try {
      await unpairSso({ variables: { providerId } });
    } catch (cause) {
      setFailure(describeError(cause));
    } finally {
      setUnpairing(null);
    }
  }

  return (
    <CardLayout
      level={2}
      title="Sign-in"
      description="People can always sign in with an emailed link. Each OpenID Connect provider adds a button for it on the login page."
      contentSlot={
        <View className="gap-4">
          {failure === null ? null : <Alert variant="destructive" title="Could not unpair" description={failure} />}
          {setup.providers.length === 0 ? (
            <EmptyState compact title="No providers yet. Paste a setup URL to pair one." />
          ) : (
            <List
              label="Sign-in providers"
              contentSlot={setup.providers.map((provider) => (
                <ListItem
                  key={provider.providerId}
                  title={`Sign in with ${provider.name}`}
                  description={providerDetails(provider)}
                  actionSlot={
                    provider.source === SsoSource.Paired && setup.canPair ? (
                      <ConfirmButton
                        aria-label={`Unpair ${provider.name}`}
                        size="sm"
                        content="Unpair"
                        variant="destructive-outline"
                        loading={unpairing === provider.providerId}
                        title={`Unpair ${provider.name}?`}
                        description="Its button leaves the login page, and Telos's clients are deleted at the provider, the one device apps use included. Accounts stay, and can still sign in with an emailed link or another provider."
                        confirmLabel="Unpair"
                        onConfirm={() => void unpair(provider.providerId)}
                      />
                    ) : undefined
                  }
                />
              ))}
            />
          )}
          {setup.canPair && hasRoom ? <PairSsoForm /> : null}
          {setup.canPair && !hasRoom ? (
            <Alert
              variant="info"
              title={`${setup.maxProviders} providers are paired`}
              description="That is as many as Telos keeps. Unpair one to pair another."
            />
          ) : null}
        </View>
      }
    />
  );
}

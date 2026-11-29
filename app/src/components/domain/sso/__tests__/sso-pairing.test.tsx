import { MockedProvider } from '@apollo/client/testing';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GraphQLError } from 'graphql';
import { describe, expect, it, vi } from 'vitest';
import { SsoSource } from '@/__generated__/graphql';
import { PairSsoDocument, SignInOptionsDocument, SsoSetupDocument, UnpairSsoDocument } from '@/lib/graphql';
import { PairSsoForm, SsoSettings } from '../sso-pairing';

// Settings' sign-in card and the paste form, in each state: loading, failed,
// no providers, paired ones to unpair, the environment's, and the limit.

const SETUP_URL = 'https://id.example.com/oidc#setup=abc&name=heautou';

function provider(providerId: string, extra: Record<string, unknown> = {}) {
  return {
    __typename: 'SsoProviderSetup',
    providerId,
    name: providerId,
    source: SsoSource.Paired,
    issuer: `https://${providerId}.example.com/oidc`,
    redirectUri: `http://telos.lan/api/auth/sso/callback/${providerId}`,
    ...extra,
  };
}

function setupResult(providers: ReturnType<typeof provider>[], extra: Record<string, unknown> = {}) {
  return {
    request: { query: SsoSetupDocument },
    result: {
      data: {
        ssoSetup: {
          __typename: 'SsoSetup',
          canPair: true,
          maxProviders: 5,
          setupWindowEndsAt: null,
          providers,
          ...extra,
        },
      },
    },
  };
}

const signInOptions = {
  request: { query: SignInOptionsDocument },
  result: {
    data: { authConfig: { __typename: 'AuthConfig', secureLocalNet: false, magicLink: true, ssoProviders: [] } },
  },
};

// biome-ignore lint/suspicious/noExplicitAny: MockedProvider's mock array type
function show(mocks: any[], ui = <SsoSettings />) {
  render(<MockedProvider mocks={mocks}>{ui}</MockedProvider>);
}

describe('SsoSettings', () => {
  it('shows nothing until the setup has loaded', () => {
    show([setupResult([])]);
    expect(screen.queryByText('Sign-in')).toBeNull();
  });

  it('says when the setup could not be read, with a retry', async () => {
    show([{ request: { query: SsoSetupDocument }, result: { errors: [new GraphQLError('Server down')] } }]);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: /try again|retry/i })).toBeTruthy();
  });

  it('says there are no providers yet, and offers the paste form', async () => {
    show([setupResult([])]);
    expect(await screen.findByText('No providers yet. Paste a setup URL to pair one.')).toBeTruthy();
    expect(screen.getByLabelText('Setup URL')).toBeTruthy();
  });

  it('lists paired providers, each with an Unpair, beside the environment’s, which has none', async () => {
    show([
      setupResult([
        provider('oidc', { name: 'Company SSO', source: SsoSource.Env }),
        provider('heautou'),
        provider('keycloak'),
      ]),
    ]);
    const list = await screen.findByRole('list', { name: 'Sign-in providers' });
    expect(within(list).getByText('Sign in with Company SSO')).toBeTruthy();
    expect(within(list).getByText(/Set by OIDC_ISSUER/)).toBeTruthy();
    expect(within(list).getByText(/api\/auth\/sso\/callback\/oidc/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Unpair Company SSO' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Unpair heautou' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unpair keycloak' })).toBeTruthy();
  });

  it('unpairs a provider once confirmed', async () => {
    const unpaired = vi.fn(() => ({ data: { unpairSso: { __typename: 'SsoSetup', canPair: true } } }));
    show([
      setupResult([provider('heautou')]),
      { request: { query: UnpairSsoDocument, variables: { providerId: 'heautou' } }, result: unpaired },
      setupResult([]),
      signInOptions,
    ]);
    await userEvent.click(await screen.findByRole('button', { name: 'Unpair heautou' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/deleted at the provider/)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unpair' }));
    await waitFor(() => expect(unpaired).toHaveBeenCalled());
    expect(await screen.findByText('No providers yet. Paste a setup URL to pair one.')).toBeTruthy();
  });

  it('says why an unpair failed', async () => {
    show([
      setupResult([provider('heautou')]),
      {
        request: { query: UnpairSsoDocument, variables: { providerId: 'heautou' } },
        result: { errors: [new GraphQLError('Only an admin can change how people sign in.')] },
      },
    ]);
    await userEvent.click(await screen.findByRole('button', { name: 'Unpair heautou' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Unpair' }));
    expect(await screen.findByText('Could not unpair')).toBeTruthy();
    expect(screen.getByText('Only an admin can change how people sign in.')).toBeTruthy();
  });

  it('says the limit is reached instead of offering the form', async () => {
    show([setupResult([provider('a'), provider('b')], { maxProviders: 2 })]);
    expect(await screen.findByText('2 providers are paired')).toBeTruthy();
    expect(screen.queryByLabelText('Setup URL')).toBeNull();
  });

  it('lists the providers but offers no changes to someone who may not pair', async () => {
    show([setupResult([provider('heautou', { issuer: null })], { canPair: false })]);
    expect(await screen.findByText('Sign in with heautou')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Unpair heautou' })).toBeNull();
    expect(screen.queryByLabelText('Setup URL')).toBeNull();
  });
});

describe('PairSsoForm', () => {
  it('pairs the pasted URL and says which provider it was', async () => {
    const onPaired = vi.fn();
    show(
      [
        setupResult([]),
        {
          request: { query: PairSsoDocument, variables: { setupUrl: SETUP_URL } },
          result: {
            data: {
              pairSso: {
                __typename: 'SsoSetup',
                canPair: true,
                providers: [{ __typename: 'SsoProviderSetup', providerId: 'heautou', name: 'heautou' }],
              },
            },
          },
        },
        setupResult([provider('heautou')]),
        signInOptions,
      ],
      <PairSsoForm onPaired={onPaired} />,
    );
    await userEvent.type(await screen.findByLabelText('Setup URL'), SETUP_URL);
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(onPaired).toHaveBeenCalledWith('heautou'));
  });

  it('says why the provider would not pair', async () => {
    show(
      [
        setupResult([]),
        {
          request: { query: PairSsoDocument, variables: { setupUrl: SETUP_URL } },
          result: {
            errors: [new GraphQLError('This setup URL has expired, was used already, or was cancelled.')],
          },
        },
      ],
      <PairSsoForm />,
    );
    await userEvent.type(await screen.findByLabelText('Setup URL'), SETUP_URL);
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText('Could not pair')).toBeTruthy();
    expect(screen.getByText(/has expired/)).toBeTruthy();
  });
});

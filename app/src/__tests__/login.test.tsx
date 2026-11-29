import { MockedProvider } from '@apollo/client/testing';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SsoSource } from '@/__generated__/graphql';
import { SignInOptionsDocument, SsoSetupDocument } from '@/lib/graphql';
import LoginScreen from '../../app/login';

// The login page's OIDC parts: a button per provider, the setup tab while a new
// instance's setup window is open, and what it says once the window has closed.

const params: { error?: string } = {};
vi.mock('expo-router', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useLocalSearchParams: () => params,
}));

const ENDS_AT = '2026-11-29T10:15:00.000Z';

function options(ssoProviders: { providerId: string; name: string }[]) {
  return {
    request: { query: SignInOptionsDocument },
    result: {
      data: {
        authConfig: {
          __typename: 'AuthConfig',
          secureLocalNet: false,
          magicLink: true,
          ssoProviders: ssoProviders.map((provider) => ({
            __typename: 'SsoProvider',
            ...provider,
            signInPath: `/api/auth/oidc-pairing/sign-in/${provider.providerId}`,
          })),
        },
      },
    },
  };
}

function setup(canPair: boolean, setupWindowEndsAt: string | null, providers: string[] = []) {
  return {
    request: { query: SsoSetupDocument },
    result: {
      data: {
        ssoSetup: {
          __typename: 'SsoSetup',
          canPair,
          maxProviders: 5,
          setupWindowEndsAt,
          providers: providers.map((providerId) => ({
            __typename: 'SsoProviderSetup',
            providerId,
            name: providerId,
            source: SsoSource.Paired,
            issuer: null,
            redirectUri: `http://telos.lan/api/auth/sso/callback/${providerId}`,
          })),
        },
      },
    },
  };
}

// biome-ignore lint/suspicious/noExplicitAny: MockedProvider's mock array type
function show(mocks: any[]) {
  render(
    <MockedProvider mocks={mocks}>
      <LoginScreen />
    </MockedProvider>,
  );
}

describe('the login page', () => {
  it('offers a button for each provider', async () => {
    show([
      options([
        { providerId: 'oidc', name: 'Company SSO' },
        { providerId: 'heautou', name: 'heautou' },
      ]),
      setup(false, null, ['oidc', 'heautou']),
    ]);
    expect(await screen.findByRole('button', { name: 'Sign in with Company SSO' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in with heautou' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Set up sign-in' })).toBeNull();
  });

  it('offers no provider button when there is none', async () => {
    show([options([]), setup(false, null)]);
    expect(await screen.findByRole('button', { name: 'Send sign-in link' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Sign in with/ })).toBeNull();
  });

  it('offers to set sign-in up on a new instance while the window is open', async () => {
    show([options([]), setup(true, ENDS_AT)]);
    expect(await screen.findByRole('tab', { name: 'Set up sign-in' })).toBeTruthy();
  });

  it('says how to set sign-in up once a new instance’s window has closed', async () => {
    show([options([]), setup(false, ENDS_AT)]);
    expect(await screen.findByText('Sign-in can no longer be set up here')).toBeTruthy();
    expect(screen.getByText(/Restart the server to pair here again/)).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Set up sign-in' })).toBeNull();
  });

  it('names the provider a failed sign-in came back from, when there is only one', async () => {
    params.error = 'access_denied';
    try {
      show([options([{ providerId: 'heautou', name: 'heautou' }]), setup(false, null, ['heautou'])]);
      expect(await screen.findByText(/Signing in with heautou didn't work \(access_denied\)/)).toBeTruthy();
    } finally {
      delete params.error;
    }
  });
});

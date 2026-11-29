import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PairingFailure, type PinnedProvider } from '@cubicecho/better-auth-oidc-pairing';
import * as dbSchema from '@telos/db/schema';
import { eq } from 'drizzle-orm';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Auth } from '../../auth/better-auth.ts';
import { AUTH_DEFAULTS } from '../../core/defaults.ts';
import { createApp } from '../../http/app.ts';
import { SSO_CALLBACK_PATH, ssoSignInPath } from '../../http/sso.ts';
import { isAdmin, isSetupWindowOpen, mayChangeSignIn, openSetupWindow } from '../../instance/settings.ts';
import { DEVICE_CODE_GRANT, forgetDeviceClientChecks } from '../../sso/device-client.ts';
import { SETUP_WINDOW_CLOSED } from '../../sso/resolvers.ts';
import { createClient, createTestAuth, createTestDb, createUser, schemaFor, type TestDb } from '../helpers.ts';
import {
  CLIENT_ID,
  DEVICE_CLIENT_ID,
  DEVICE_REGISTRATION_TOKEN,
  type FakeProvider,
  REGISTRATION_TOKEN,
  SETUP_TOKEN,
  startFakeProvider,
} from './fake-provider.ts';

// Pairing with a provider by pasting a setup URL, through the app's GraphQL and
// the pairing plugin, against a stand-in for heautou's Dynamic Client
// Registration: Telos's own client, and the device client beside it.

const SETUP = `query {
  ssoSetup { canPair maxProviders setupWindowEndsAt providers { providerId name source issuer redirectUri } }
}`;
const PAIR = 'mutation ($url: String!) { pairSso(setupUrl: $url) { canPair providers { providerId name source } } }';
const UNPAIR = 'mutation ($id: String!) { unpairSso(providerId: $id) { providers { providerId } } }';
const CONFIG = '{ authConfig { ssoProviders { providerId name signInPath deviceClientId } } }';
const DEVICE_CONFIG = '{ authConfig { ssoProviders { providerId deviceClientId } sso { deviceClientId } } }';

const MS_PER_MINUTE = 60_000;

interface ProviderSetup {
  providerId: string;
  name: string;
  source: string;
  issuer: string | null;
  redirectUri: string;
}

let db: TestDb;
let provider: FakeProvider;
let auth: Auth;
let appServer: Server;
let appUrl: string;
const originalEnv = { ...process.env };

beforeEach(async () => {
  for (const name of ['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'OIDC_DEVICE_CLIENT_ID']) {
    delete process.env[name];
  }
  forgetDeviceClientChecks();
  db = await createTestDb();
  provider = await startFakeProvider();
  // createApp builds the routes before it listens, and SERVER_URL has to name the port it ends up on.
  const outer = express();
  appServer = await new Promise<Server>((resolve) => {
    const listening = outer.listen(0, '127.0.0.1', () => resolve(listening));
  });
  appUrl = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}`;
  // The redirect URI registered with the provider is built from SERVER_URL; the login page from APP_URL.
  process.env.APP_URL = appUrl;
  process.env.SERVER_URL = appUrl;
  auth = createTestAuth(db).auth;
  outer.use(createApp({ db, auth, schema: schemaFor(db, false).schema, ai: false, version: '0' }).app);
});

afterEach(async () => {
  process.env = { ...originalEnv };
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => {
    appServer.closeAllConnections();
    appServer.close(() => resolve());
  });
  await provider.close();
});

/**
 * A client signed in as a user with a real session, which is what the pairing plugin reads the caller from.
 *
 * @param userId Who is calling. Nobody by default.
 * @param as The auth instance the session is made on and the client uses.
 */
async function client(userId: string | null = null, as = auth) {
  const token = userId === null ? null : (await (await as.$context).internalAdapter.createSession(userId)).token;
  const headers = new Headers(token === null ? {} : { authorization: `Bearer ${token}` });
  return createClient(db, userId, { auth: as, headers });
}

/** Runs an operation that must fail once, and answers the error's message beside its extensions. */
async function errorOf(operation: string, variables: Record<string, unknown>, userId: string | null = null, as = auth) {
  const result = await (await client(userId, as)).run(operation, variables);
  expect(result.errors).toHaveLength(1);
  const [error] = result.errors ?? [];
  return { message: error?.message, ...error?.extensions };
}

function pairError(url: string, userId: string | null = null, as = auth) {
  return errorOf(PAIR, { url }, userId, as);
}

async function providers(userId: string | null = null): Promise<ProviderSetup[]> {
  return (await (await client(userId)).expectOk(SETUP)).ssoSetup.providers;
}

/** An auth instance whose server started longer ago than the setup window lasts. */
function lateAuth(): Auth {
  const startedAt = new Date(Date.now() - (AUTH_DEFAULTS.ssoSetupWindowMinutes + 1) * MS_PER_MINUTE);
  return createTestAuth(db, { startedAt }).auth;
}

async function makeAdmin(email: string): Promise<string> {
  const id = await createUser(db, email);
  await db.update(dbSchema.users).set({ isAdmin: true }).where(eq(dbSchema.users.id, id));
  return id;
}

describe('pairSso', () => {
  it('registers Telos and puts the button on the login page without a restart', async () => {
    expect((await (await client()).expectOk(CONFIG)).authConfig.ssoProviders).toEqual([]);
    expect((await (await client()).expectOk(SETUP)).ssoSetup).toMatchObject({
      providers: [],
      canPair: true,
      maxProviders: AUTH_DEFAULTS.oidcMaxProviders,
    });

    const data = await (await client()).expectOk(PAIR, { url: provider.setupUrl() });
    expect(data.pairSso).toEqual({
      canPair: true,
      providers: [{ providerId: 'heautou', name: 'heautou', source: 'PAIRED' }],
    });

    expect(provider.registrations).toHaveLength(1);
    const [registration] = provider.registrations;
    expect(registration?.authorization).toBe(`Bearer ${SETUP_TOKEN}`);
    // client_uri is how heautou finds Telos's protected resource metadata, and with it the API to offer.
    expect(registration?.body).toEqual({
      client_name: 'Telos',
      client_uri: appUrl,
      redirect_uris: [`${appUrl}${SSO_CALLBACK_PATH}/heautou`],
      token_endpoint_auth_method: 'client_secret_basic',
      grant_types: ['authorization_code'],
      response_types: ['code'],
    });
    expect(await providers()).toEqual([
      {
        providerId: 'heautou',
        name: 'heautou',
        source: 'PAIRED',
        issuer: provider.issuer,
        redirectUri: `${appUrl}${SSO_CALLBACK_PATH}/heautou`,
      },
    ]);
    expect((await (await client()).expectOk(CONFIG)).authConfig.ssoProviders).toEqual([
      { providerId: 'heautou', name: 'heautou', signInPath: ssoSignInPath('heautou'), deviceClientId: null },
    ]);

    // The running server's sign-in now goes to the provider, as the new client.
    const start = await fetch(`${appUrl}${ssoSignInPath('heautou')}`, { redirect: 'manual' });
    expect(start.status).toBe(302);
    const authorize = new URL(start.headers.get('location') ?? '');
    expect(`${authorize.origin}${authorize.pathname}`).toBe(`${provider.issuer}/auth`);
    expect(authorize.searchParams.get('client_id')).toBe(CLIENT_ID);
  });

  it('says a used or expired setup URL is spent, and keeps nothing', async () => {
    const error = await pairError(provider.setupUrl('iat-used'));
    expect(error).toMatchObject({ code: 'BAD_USER_INPUT', reason: PairingFailure.Expired });
    expect(error.message).toMatch(/new one/);
    expect(await providers()).toEqual([]);
  });

  it('passes on why the provider refused the registration', async () => {
    provider.answer = 'badRedirect';
    const error = await pairError(provider.setupUrl());
    expect(error).toMatchObject({ code: 'BAD_USER_INPUT', reason: PairingFailure.Refused });
    expect(error.message).toMatch(/redirect_uris must use https/);
  });

  it('says when the provider is rate limiting', async () => {
    provider.answer = 'rateLimited';
    expect(await pairError(provider.setupUrl())).toMatchObject({
      code: 'TOO_MANY_REQUESTS',
      reason: PairingFailure.RateLimited,
    });
  });

  it('refuses a discovery document that names another issuer, before sending the token', async () => {
    provider.claimedIssuer = 'https://evil.example.com/oidc';
    expect(await pairError(provider.setupUrl())).toMatchObject({
      code: 'BAD_USER_INPUT',
      reason: PairingFailure.NotAProvider,
    });
    expect(provider.registrations).toHaveLength(0);
  });

  it('says when nothing answers at the URL', async () => {
    expect(await pairError('http://127.0.0.1:1/oidc#setup=abc')).toMatchObject({
      reason: PairingFailure.NotAProvider,
    });
  });

  it('says when the provider cannot pair, and refuses an empty URL', async () => {
    provider.canRegister = false;
    expect(await pairError(provider.setupUrl())).toMatchObject({ reason: PairingFailure.NoRegistration });
    expect(await pairError('  ')).toMatchObject({ code: 'BAD_USER_INPUT', reason: PairingFailure.BadUrl });
  });

  it('will not pair the same issuer twice', async () => {
    await (await client()).expectOk(PAIR, { url: provider.setupUrl() });
    expect(await pairError(provider.setupUrl(undefined, 'again'))).toMatchObject({
      code: 'CONFLICT',
      reason: 'ALREADY_PAIRED',
    });
    expect(provider.registrations).toHaveLength(1);
  });

  it('pairs a second provider beside the first, and the login page offers both', async () => {
    const second = await startFakeProvider();
    try {
      await (await client()).expectOk(PAIR, { url: provider.setupUrl() });
      const data = await (await client()).expectOk(PAIR, { url: second.setupUrl(undefined, 'keycloak') });
      const ids = data.pairSso.providers.map((each: { providerId: string }) => each.providerId);
      expect(ids).toEqual(['heautou', 'keycloak']);
      const offered = (await (await client()).expectOk(CONFIG)).authConfig.ssoProviders;
      expect(offered).toHaveLength(2);
      expect(offered).toContainEqual({
        providerId: 'keycloak',
        name: 'keycloak',
        signInPath: ssoSignInPath('keycloak'),
        deviceClientId: null,
      });
    } finally {
      await second.close();
    }
  });

  it(`refuses a provider past the limit of ${AUTH_DEFAULTS.oidcMaxProviders}`, async () => {
    const others = await Promise.all(
      Array.from({ length: AUTH_DEFAULTS.oidcMaxProviders - 1 }, () => startFakeProvider()),
    );
    try {
      for (const [index, each] of [provider, ...others].entries()) {
        await (await client()).expectOk(PAIR, { url: each.setupUrl(undefined, `provider-${index}`) });
      }
      // Refused before anything is asked of the provider, so nothing has to answer at this one.
      expect(await pairError('http://127.0.0.1:1/oidc#setup=abc')).toMatchObject({
        code: 'CONFLICT',
        reason: 'TOO_MANY_PROVIDERS',
      });
      expect(await providers()).toHaveLength(AUTH_DEFAULTS.oidcMaxProviders);
    } finally {
      await Promise.all(others.map((each) => each.close()));
    }
  });
});

describe('the device client', () => {
  it('is registered with the same token when the provider offers the device flow', async () => {
    provider.offersDeviceFlow = true;
    await (await client()).expectOk(PAIR, { url: provider.setupUrl() });
    expect(provider.registrations).toHaveLength(2);
    expect(provider.registrations[1]?.authorization).toBe(`Bearer ${SETUP_TOKEN}`);
    expect(provider.registrations[1]?.body).toEqual({
      client_name: 'Telos devices',
      client_uri: appUrl,
      redirect_uris: [],
      token_endpoint_auth_method: 'none',
      grant_types: [DEVICE_CODE_GRANT, 'refresh_token'],
      response_types: [],
    });
    const rows = await db.select().from(dbSchema.ssoDeviceClients);
    expect(rows).toMatchObject([
      {
        providerId: 'heautou',
        clientId: DEVICE_CLIENT_ID,
        registrationAccessToken: DEVICE_REGISTRATION_TOKEN,
        registrationClientUri: `${provider.issuer}/reg/${DEVICE_CLIENT_ID}`,
      },
    ]);
  });

  it('is told to device apps only once the provider has turned its device flow on', async () => {
    provider.offersDeviceFlow = true;
    await (await client()).expectOk(PAIR, { url: provider.setupUrl() });
    const deviceClient = async () => (await (await client()).expectOk(DEVICE_CONFIG)).authConfig;
    expect(await deviceClient()).toEqual({
      ssoProviders: [{ providerId: 'heautou', deviceClientId: null }],
      sso: { deviceClientId: null },
    });

    provider.deviceFlowOn = true;
    // The answer is remembered for a while, so reading again does not ask.
    expect((await deviceClient()).ssoProviders[0].deviceClientId).toBeNull();
    expect(provider.deviceReads).toBe(1);
    forgetDeviceClientChecks();
    expect(await deviceClient()).toEqual({
      ssoProviders: [{ providerId: 'heautou', deviceClientId: DEVICE_CLIENT_ID }],
      sso: { deviceClientId: DEVICE_CLIENT_ID },
    });

    // The provider's admin turned it off, which removed it.
    provider.deviceClientExists = false;
    forgetDeviceClientChecks();
    expect((await deviceClient()).ssoProviders[0].deviceClientId).toBeNull();
  });

  it('is the paired provider’s own: OIDC_DEVICE_CLIENT_ID is the environment’s provider’s', async () => {
    provider.offersDeviceFlow = true;
    provider.deviceFlowOn = true;
    await (await client()).expectOk(PAIR, { url: provider.setupUrl() });
    process.env.OIDC_DEVICE_CLIENT_ID = 'home-assistant';
    expect((await (await client()).expectOk(DEVICE_CONFIG)).authConfig.ssoProviders).toEqual([
      { providerId: 'heautou', deviceClientId: DEVICE_CLIENT_ID },
    ]);
  });

  it('is not asked for when the provider has no device flow', async () => {
    await (await client()).expectOk(PAIR, { url: provider.setupUrl() });
    expect(provider.registrations).toHaveLength(1);
    expect(await db.select().from(dbSchema.ssoDeviceClients)).toEqual([]);
  });

  it('does not stop pairing when the provider allows the token once', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    provider.offersDeviceFlow = true;
    provider.allowsDeviceClient = false;
    const data = await (await client()).expectOk(PAIR, { url: provider.setupUrl() });
    expect(data.pairSso.providers).toEqual([{ providerId: 'heautou', name: 'heautou', source: 'PAIRED' }]);
    expect(await db.select().from(dbSchema.ssoDeviceClients)).toEqual([]);
  });

  it('is deleted at the provider, and forgotten, on unpairing', async () => {
    provider.offersDeviceFlow = true;
    await (await client()).expectOk(PAIR, { url: provider.setupUrl() });
    await (await client()).expectOk(UNPAIR, { id: 'heautou' });
    expect(provider.deletions).toEqual([`Bearer ${REGISTRATION_TOKEN}`]);
    expect(provider.deviceDeletions).toEqual([`Bearer ${DEVICE_REGISTRATION_TOKEN}`]);
    expect(provider.deviceClientExists).toBe(false);
    expect(await db.select().from(dbSchema.ssoDeviceClients)).toEqual([]);
  });
});

describe('who may pair', () => {
  it('is anyone while there are no accounts and the setup window is open', async () => {
    const { ssoSetup } = await (await client()).expectOk(SETUP);
    expect(ssoSetup.canPair).toBe(true);
    expect(new Date(ssoSetup.setupWindowEndsAt ?? '').getTime()).toBe(auth.setupWindow.endsAt.getTime());
  });

  it('is nobody signed out once the setup window has closed, and says what to do instead', async () => {
    const late = lateAuth();
    const { ssoSetup } = await (await client(null, late)).expectOk(SETUP);
    expect(ssoSetup.canPair).toBe(false);
    expect(new Date(ssoSetup.setupWindowEndsAt ?? '').getTime()).toBe(late.setupWindow.endsAt.getTime());

    const error = await pairError(provider.setupUrl(), null, late);
    expect(error).toMatchObject({ code: 'FORBIDDEN', reason: SETUP_WINDOW_CLOSED });
    expect(error.message).toMatch(/Restart the server/);
    expect(error.message).toMatch(/Settings/);
    expect(provider.registrations).toHaveLength(0);
  });

  it('is only an admin once anyone has an account, at any time', async () => {
    const admin = await makeAdmin('admin@example.com');
    const member = await createUser(db, 'member@example.com');

    const signedOut = (await (await client()).expectOk(SETUP)).ssoSetup;
    expect(signedOut).toMatchObject({ canPair: false, setupWindowEndsAt: null });
    expect((await (await client(member)).expectOk(SETUP)).ssoSetup.canPair).toBe(false);
    expect((await (await client(admin)).expectOk(SETUP)).ssoSetup.canPair).toBe(true);

    const refusal = await pairError(provider.setupUrl());
    expect(refusal).toMatchObject({ code: 'FORBIDDEN', reason: 'NOT_ALLOWED_TO_PAIR' });
    expect(refusal.message).toMatch(/Only an admin/);
    expect(await pairError(provider.setupUrl(), member)).toMatchObject({ code: 'FORBIDDEN' });
    expect(provider.registrations).toHaveLength(0);

    // The window is only for an instance with no accounts: an admin pairs long after it closed.
    await (await client(admin, lateAuth())).expectOk(PAIR, { url: provider.setupUrl() });
    expect(await providers(admin)).toMatchObject([{ source: 'PAIRED', issuer: provider.issuer }]);
    expect(await providers()).toMatchObject([{ issuer: null }]);
  });

  it('opens the window for the configured minutes from the start', async () => {
    const startedAt = new Date('2026-01-01T00:00:00Z');
    const window = openSetupWindow(startedAt);
    expect(window.endsAt.getTime() - startedAt.getTime()).toBe(AUTH_DEFAULTS.ssoSetupWindowMinutes * MS_PER_MINUTE);
    expect(isSetupWindowOpen(window, new Date(window.endsAt.getTime() - 1))).toBe(true);
    expect(isSetupWindowOpen(window, window.endsAt)).toBe(false);
    expect(await mayChangeSignIn(db, null, window, startedAt)).toBe(true);
    expect(await mayChangeSignIn(db, null, window, window.endsAt)).toBe(false);
  });

  it('makes the first account better-auth creates the admin, and no other', async () => {
    const internal = (await auth.$context).internalAdapter;
    const source = { method: 'test' };
    const first = await internal.createUser({ email: 'first@example.com', name: 'first', emailVerified: true }, source);
    const second = await internal.createUser(
      { email: 'second@example.com', name: 'second', emailVerified: true },
      source,
    );
    expect(await isAdmin(db, first.id)).toBe(true);
    expect(await isAdmin(db, second.id)).toBe(false);
  });
});

describe('unpairSso', () => {
  it('deletes the client at the provider and takes the button away', async () => {
    const admin = await makeAdmin('admin@example.com');
    await (await client(admin)).expectOk(PAIR, { url: provider.setupUrl() });

    const data = await (await client(admin)).expectOk(UNPAIR, { id: 'heautou' });
    expect(data.unpairSso).toEqual({ providers: [] });
    expect(provider.deletions).toEqual([`Bearer ${REGISTRATION_TOKEN}`]);
    expect((await (await client(admin)).expectOk(CONFIG)).authConfig.ssoProviders).toEqual([]);

    // With nothing paired, the sign-in route sends the browser back to the login page.
    const start = await fetch(`${appUrl}${ssoSignInPath('heautou')}`, { redirect: 'manual' });
    const location = new URL(start.headers.get('location') ?? '');
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('error')).toBeTruthy();
  });

  it('removes only the provider it names', async () => {
    const second = await startFakeProvider();
    try {
      const admin = await makeAdmin('admin@example.com');
      await (await client(admin)).expectOk(PAIR, { url: provider.setupUrl() });
      await (await client(admin)).expectOk(PAIR, { url: second.setupUrl(undefined, 'keycloak') });
      const data = await (await client(admin)).expectOk(UNPAIR, { id: 'keycloak' });
      expect(data.unpairSso).toEqual({ providers: [{ providerId: 'heautou' }] });
      expect(provider.deletions).toEqual([]);
      expect(second.deletions).toHaveLength(1);
    } finally {
      await second.close();
    }
  });

  it('answers NOT_FOUND for an id no provider has', async () => {
    const admin = await makeAdmin('admin@example.com');
    expect(await errorOf(UNPAIR, { id: 'nothing' }, admin)).toMatchObject({
      code: 'NOT_FOUND',
      reason: 'NO_SUCH_PROVIDER',
    });
  });

  it('counts a client the provider already removed as gone', async () => {
    const admin = await makeAdmin('admin@example.com');
    await (await client(admin)).expectOk(PAIR, { url: provider.setupUrl() });
    provider.deleteStatus = 401;
    await (await client(admin)).expectOk(UNPAIR, { id: 'heautou' });
    expect(await providers(admin)).toEqual([]);
  });

  it('forgets the pairing even when the provider will not delete the client', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const admin = await makeAdmin('admin@example.com');
    await (await client(admin)).expectOk(PAIR, { url: provider.setupUrl() });
    provider.deleteStatus = 500;
    await (await client(admin)).expectOk(UNPAIR, { id: 'heautou' });
    expect(await providers(admin)).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[sso]'));
  });

  it('is an admin’s once anyone has an account', async () => {
    await (await client()).expectOk(PAIR, { url: provider.setupUrl() });
    await makeAdmin('admin@example.com');
    const member = await createUser(db, 'member@example.com');
    expect(await errorOf(UNPAIR, { id: 'heautou' }, member)).toMatchObject({ code: 'FORBIDDEN' });
    expect(await providers()).toHaveLength(1);
  });
});

describe('a provider set in the environment', () => {
  /** What OIDC_ISSUER and friends would say. */
  const PINNED: PinnedProvider = {
    issuer: 'https://env.example.com/oidc',
    clientId: 'telos',
    clientSecret: 'env-secret',
    clientAuth: 'client_secret_basic',
    name: 'Company SSO',
  };

  // The real instance passes the environment's provider as `pinned`; every instance on this database does
  // the same here, since each one writes or removes its row.
  beforeEach(() => {
    auth = createTestAuth(db, { pinned: PINNED }).auth;
  });

  it('is listed as the environment’s, and offered first on the login page', async () => {
    expect(await providers()).toEqual([
      {
        providerId: 'oidc',
        name: 'Company SSO',
        source: 'ENV',
        // Shown: nobody has an account yet and the window is open, so anyone may change sign-in.
        issuer: PINNED.issuer,
        redirectUri: `${appUrl}${SSO_CALLBACK_PATH}/oidc`,
      },
    ]);
    await (await client()).expectOk(PAIR, { url: provider.setupUrl() });
    expect((await (await client()).expectOk(CONFIG)).authConfig.ssoProviders).toEqual([
      { providerId: 'oidc', name: 'Company SSO', signInPath: ssoSignInPath('oidc'), deviceClientId: null },
      { providerId: 'heautou', name: 'heautou', signInPath: ssoSignInPath('heautou'), deviceClientId: null },
    ]);
  });

  it('tells device apps OIDC_DEVICE_CLIENT_ID as its device client', async () => {
    process.env.OIDC_DEVICE_CLIENT_ID = 'home-assistant';
    expect((await (await client()).expectOk(DEVICE_CONFIG)).authConfig).toEqual({
      ssoProviders: [{ providerId: 'oidc', deviceClientId: 'home-assistant' }],
      sso: { deviceClientId: 'home-assistant' },
    });
  });

  it('cannot be unpaired from the app', async () => {
    const admin = await makeAdmin('admin@example.com');
    expect(await errorOf(UNPAIR, { id: 'oidc' }, admin)).toMatchObject({
      code: 'FORBIDDEN',
      reason: 'SET_BY_ENVIRONMENT',
    });
    expect(await providers(admin)).toMatchObject([{ providerId: 'oidc', issuer: PINNED.issuer }]);
  });

  it('is removed once the environment no longer names it', async () => {
    expect(await providers()).toHaveLength(1);
    auth = createTestAuth(db, { pinned: null }).auth;
    expect(await providers()).toEqual([]);
  });
});

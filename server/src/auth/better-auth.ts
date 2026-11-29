import { apiKey } from '@better-auth/api-key';
import { oidcPairingPlugins, type PinnedProvider } from '@cubicecho/better-auth-oidc-pairing';
import type { DB } from '@telos/db';
import * as dbSchema from '@telos/db/schema';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { bearer, magicLink } from 'better-auth/plugins';
import { seedPrompts } from '../agents/prompts.ts';
import { appLink, appUrl, authSecret, serverUrl, smtpConfigured } from '../core/config.ts';
import { AUTH_DEFAULTS } from '../core/defaults.ts';
import { claimFirstAdmin, mayChangeSignIn, openSetupWindow } from '../instance/settings.ts';
import { forgetDeviceClient, registerDeviceClient } from '../sso/device-client.ts';
import { sendMagicLinkEmail } from './email.ts';

// Sessions, magic links, OIDC sign-in and API keys, all through better-auth.
// auth/endpoints.ts serves its endpoints as GraphQL fields that call
// `auth.api` directly, and the bearer plugin is what lets a request carry its
// session as `Authorization: Bearer <token>`. The one exception is OIDC, whose
// two browser redirects http/sso.ts serves over HTTP.
//
// OIDC providers are @better-auth/sso rows, kept by
// @cubicecho/better-auth-oidc-pairing: the environment's (OIDC_ISSUER, passed
// as `pinned`) and any paired from a setup URL. A pairing is a row the plugin
// reads per sign-in, so the instance is built once, at boot, and never rebuilt.

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_DAY = 24 * 60 * 60;

/** better-auth's id for the magic-link plugin. */
const MAGIC_LINK_PLUGIN_ID = 'magic-link';
/** What Telos asks providers to call it when it registers. */
const CLIENT_NAME = 'Telos';
/** The app's page that spends the one-time token an OIDC sign-in ends with. */
const SIGNED_IN_PATH = '/auth/sso';
/** The login page, which reads `?error=` and says signing in failed. */
const FAILED_PATH = '/login';

/** What the API keys this server mints start with, so a leaked one is recognisable. */
export const API_KEY_PREFIX = 'telos_';

/** What delivering one sign-in link is given. */
export interface MagicLink {
  email: string;
  /** The link to the app's verify screen, with the token in its query. */
  url: string;
  token: string;
}

/** Overrides for tests. Production uses the defaults. */
export interface AuthOptions {
  /** What better-auth signs with. The default is `authSecret()`. */
  secret?: string | undefined;
  /**
   * Delivers a sign-in link; tests pass a fake that captures it. The default is
   * `sendMagicLinkEmail` when SMTP_URL is set, and no links at all otherwise.
   */
  sendMagicLink?: ((link: MagicLink) => Promise<void>) | undefined;
  /**
   * The provider set in the environment (config.ts `oidcConfig`), or null for none, which removes one
   * written before. Left out, the environment's provider row is not touched at all: only the instance
   * `index.ts` builds passes it, so an instance built for anything else (describing the GraphQL fields, a
   * test) can never delete the real one's row. Every instance on one database must agree on it.
   */
  pinned?: PinnedProvider | null | undefined;
  /**
   * When the server started, which opens the setup window (instance/settings.ts). `index.ts` passes the
   * time it captured at boot; a test passes one long ago to play an instance whose window has closed.
   * Defaults to now.
   */
  startedAt?: Date | undefined;
}

/**
 * Builds the better-auth instance. Server code calls `auth.api.*`, and none of
 * its REST routes are mounted.
 *
 * @param db - The database users, sessions and pending links are kept in.
 * @param [options] - Test overrides.
 * @returns The auth instance, with the setup window its pairing rule is checked against.
 */
export function createAuth(db: DB, options: AuthOptions = {}) {
  const setupWindow = openSetupWindow(options.startedAt ?? new Date());
  const deliver = options.sendMagicLink ?? (smtpConfigured() ? sendMagicLinkEmail : undefined);
  const magicLinkPlugins =
    deliver === undefined
      ? []
      : [
          magicLink({
            // better-auth takes seconds.
            expiresIn: AUTH_DEFAULTS.magicLinkTtlMinutes * SECONDS_PER_MINUTE,
            storeToken: 'hashed',
            // Links go to the app, which calls magicLinkVerify over GraphQL.
            sendMagicLink: ({ email, token }) => deliver({ email, token, url: magicLinkUrl(token) }),
          }),
        ];
  const auth = betterAuth({
    // The rc drizzle instance is keyed by relations rather than tables, so the
    // adapter cannot discover models itself: map better-auth's names onto ours.
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: dbSchema.users,
        session: dbSchema.sessions,
        account: dbSchema.accounts,
        verification: dbSchema.verifications,
        apikey: dbSchema.apikeys,
        ssoProvider: dbSchema.ssoProviders,
      },
    }),
    secret: options.secret ?? authSecret(),
    // The OIDC routes are served here (http/sso.ts), which in development is not the app's origin.
    baseURL: serverUrl(),
    // So a sign-in may finish on the app's pages when they are another origin. better-auth merges this
    // with the pairing plugin's own list, the paired providers' origins.
    trustedOrigins: [new URL(appUrl()).origin],
    // Every id column is a uuid, and existing users keep theirs.
    advanced: { database: { generateId: 'uuid' } },
    session: { expiresIn: AUTH_DEFAULTS.sessionTtlDays * SECONDS_PER_DAY },
    // Where an OIDC callback goes when it cannot tell where the sign-in came
    // from (no state, or state that cannot be read): the login page, which
    // shows the error, rather than better-auth's own error page.
    onAPIError: { errorURL: appLink(FAILED_PATH) },
    // Every way an account is made (a link, SECURE_LOCAL_NET, OIDC) goes through
    // better-auth's adapter, so this is the one place the first one becomes the
    // admin, and every one gets the prompts an account starts with. There is no
    // `before` hook: an OIDC account's blank name is the pairing plugin's to
    // fill in (`name`, else `preferred_username`, else the address's local
    // part), so one added here must leave a blank name alone on `/sso/` paths.
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            await claimFirstAdmin(db, user.id);
            await seedPrompts(db, user.id);
          },
        },
      },
    },
    plugins: [
      apiKey({
        enableMetadata: true,
        defaultPrefix: API_KEY_PREFIX,
        requireName: true,
        // The plugin's per-key limit (10 requests a day) would starve any real
        // MCP client.
        rateLimit: { enabled: false },
      }),
      bearer(),
      // OIDC providers: the environment's, and any paired from a setup URL in the
      // app. A sign-in ends on the app's /auth/sso with a one-time token, which it
      // spends over GraphQL (verifyOneTimeToken), as /auth/verify spends a magic
      // token, so the session never rides in a URL or a cookie. An address a
      // provider vouches for signs in to the account that has it, even one Telos
      // never checked itself (made under SECURE_LOCAL_NET): the plugin's default.
      ...oidcPairingPlugins({
        clientName: CLIENT_NAME,
        canPair: ({ userId }) => mayChangeSignIn(db, userId, setupWindow),
        // Only when the caller said: an instance that leaves it out must not touch the environment's row.
        ...(options.pinned === undefined ? {} : { pinned: options.pinned }),
        // Telos's own address, under which it serves its protected resource metadata
        // (http/protected-resource.ts): how heautou finds Telos's API to offer its admin.
        clientMetadata: { client_uri: serverUrl() },
        // The public client for device apps, registered with the same setup token, and deleted with the pairing.
        afterPair: (event) => registerDeviceClient(db, event),
        afterUnpair: (event) => forgetDeviceClient(db, event),
        // Absolute: in development the app is not on this server's origin.
        signedInURL: appLink(SIGNED_IN_PATH),
        errorURL: appLink(FAILED_PATH),
        settings: {
          handOffTokenTtlMinutes: AUTH_DEFAULTS.oneTimeTokenTtlMinutes,
          providerTimeoutMs: AUTH_DEFAULTS.oidcPairingTimeoutMs,
          providerName: AUTH_DEFAULTS.oidcName,
          maxPairedProviders: AUTH_DEFAULTS.oidcMaxProviders,
        },
      }),
      ...magicLinkPlugins,
    ],
  });
  // The window travels with the instance whose `canPair` it decides, so what the login page is told
  // about it (sso/resolvers.ts) can never be another window than the one pairing is checked against.
  return Object.assign(auth, { setupWindow });
}

/** The better-auth instance `createAuth` builds, plugins included, and its setup window. */
export type Auth = ReturnType<typeof createAuth>;

/** The app's verify screen, which hands the token to `magicLinkVerify`. */
export function magicLinkUrl(token: string): string {
  return appLink(`/auth/verify?token=${encodeURIComponent(token)}`);
}

/**
 * Whether this instance emails sign-in links.
 *
 * @param auth - The auth instance.
 * @returns true when it was built with a way to deliver them.
 */
export function sendsMagicLinks(auth: Auth): boolean {
  return auth.options.plugins.some((plugin) => plugin.id === MAGIC_LINK_PLUGIN_ID);
}

/** How an account made by a SECURE_LOCAL_NET sign-in is labelled in better-auth's hooks. */
const LOCAL_NET_METHOD = 'secure-local-net';

/**
 * What a new account is called until its owner says otherwise.
 *
 * @param email - The account's address, already normalized.
 * @returns The part of the address before the `@`.
 */
export function nameFor(email: string): string {
  return email.split('@')[0] ?? email;
}

/**
 * Signs an address in on the strength of the network alone, creating the
 * account on first use. Only for SECURE_LOCAL_NET; see config.ts.
 *
 * @param auth - The auth instance.
 * @param email - The address, already normalized.
 * @returns The session's bearer token and user.
 */
export async function signInOnLocalNet(auth: Auth, email: string): Promise<{ token: string; userId: string }> {
  const ctx = await auth.$context;
  const found = await ctx.internalAdapter.findUserByEmail(email);
  const user =
    found?.user ??
    (await ctx.internalAdapter.createUser(
      { email, name: nameFor(email), emailVerified: false },
      { method: LOCAL_NET_METHOD },
    ));
  const session = await ctx.internalAdapter.createSession(user.id);
  return { token: session.token, userId: user.id };
}

/**
 * Mints an API key for a user, server-side: for tests and seeding, which have
 * no session to mint one with. Returns the plaintext key, which is never
 * stored and so exists only in this return value.
 */
export async function mintApiKey(
  auth: Auth,
  input: { userId: string; name: string; expiresInDays?: number | null | undefined },
): Promise<{ id: string; key: string }> {
  const created = await auth.api.createApiKey({
    body: {
      userId: input.userId,
      name: input.name,
      ...(input.expiresInDays ? { expiresIn: input.expiresInDays * SECONDS_PER_DAY } : {}),
    },
  });
  return { id: created.id, key: created.key };
}

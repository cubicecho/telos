import { extendSchema, GraphQLError, type GraphQLSchema, parse } from 'graphql';
import type { QueryResolvers } from '../../__generated__/resolvers.ts';
import { secureLocalNet } from '../core/config.ts';
import type { Context } from '../core/context.ts';
import { attachResolvers } from '../graphql/attach-resolvers.ts';
import { ssoSignInPath } from '../http/sso.ts';
import { instanceAiOn } from '../instance/settings.ts';
import { deviceClientIdFor } from '../sso/device-client.ts';
import { byOffering, listProviders } from '../sso/resolvers.ts';
import { sendsMagicLinks } from './better-auth.ts';

// What this instance offers, and who a request is. Signing in is better-auth's
// own `signInMagicLink` and `magicLinkVerify`, served by auth/endpoints.ts.

const AUTH_SDL = parse(`
  "What this instance offers, readable before signing in."
  type AuthConfig {
    "Any email address signs in at once, with no link (SECURE_LOCAL_NET). Private networks only."
    secureLocalNet: Boolean!
    "Whether the instance can email sign-in links (SMTP_URL is set)."
    magicLink: Boolean!
    "Whether AI is on for the instance: offered, and switched on by an admin. Off, the app shows no AI surface."
    ai: Boolean!
    "Whether the server offers AI at all (AI_ENABLED is not false), so an admin has a switch to flip."
    aiAvailable: Boolean!
    "The OIDC providers to sign in with, one login button each: OIDC_ISSUER's first, then the paired ones. Empty when there are none."
    ssoProviders: [SsoProvider!]!
    "The first of ssoProviders, or null when there are none."
    sso: SsoProvider @deprecated(reason: "There may be several providers: read ssoProviders.")
  }

  "An OpenID Connect provider the login page offers."
  type SsoProvider {
    "The provider's id: the last part of signInPath."
    providerId: String!
    "What the button calls it (OIDC_NAME, or the name in the setup URL)."
    name: String!
    "Where the button sends the browser, on the API's origin. A path, not a URL: the app prefixes the API's address, which in development it works out from the page's own host."
    signInPath: String!
    "The public client a device app (Home Assistant) uses at this provider for the device flow: OIDC_DEVICE_CLIENT_ID for the environment's provider, the one pairing registered for a paired one once the provider has turned its device flow on, else null. Its access tokens, issued for this server's API audience, are accepted as a bearer."
    deviceClientId: String
  }

  extend type Query {
    authConfig: AuthConfig!
  }
`);

/**
 * The signed-out refusal: no session, an expired one, or a provider token that
 * is not good. The app drops its session on it and goes to the login page; a
 * device app fetches a fresh token.
 *
 * @param message What the caller is told.
 * @returns An UNAUTHENTICATED error.
 */
export function unauthenticated(message = 'Unauthenticated'): GraphQLError {
  return new GraphQLError(message, { extensions: { code: 'UNAUTHENTICATED' } });
}

export function requireAuth(ctx: Context): string {
  if (!ctx.userId) throw unauthenticated();
  return ctx.userId;
}

/**
 * The login page's OIDC buttons: the environment's provider, then the paired
 * ones. Read afresh, so a pairing shows at once.
 *
 * @param context The request.
 * @returns One button per provider, with the device client device apps use at it.
 */
export async function ssoProviders(context: Context) {
  const { providers } = await listProviders(context);
  return Promise.all(
    [...providers].sort(byOffering).map(async (provider) => ({
      providerId: provider.providerId,
      name: provider.name,
      signInPath: ssoSignInPath(provider.providerId),
      deviceClientId: await deviceClientIdFor(context.db, provider),
    })),
  );
}

/**
 * What the instance offers, as `authConfig` answers it.
 *
 * @param context - The request, for its auth instance and database.
 * @param ai - Whether AI is on for the instance, as the caller has worked it out.
 * @param aiAvailable - Whether the server offers AI at all.
 * @returns The `AuthConfig`.
 */
export async function authConfigFor(context: Context, ai: boolean, aiAvailable: boolean) {
  const providers = await ssoProviders(context);
  return {
    secureLocalNet: secureLocalNet(),
    magicLink: sendsMagicLinks(context.auth),
    ai,
    aiAvailable,
    ssoProviders: providers,
    // For device apps written against one provider: the same first one the protected-resource metadata names.
    sso: providers[0] ?? null,
  };
}

export function applyAuthExtension(schema: GraphQLSchema, options: { ai: boolean }): GraphQLSchema {
  const extendedSchema = extendSchema(schema, AUTH_SDL);
  const queries: QueryResolvers = {};
  queries.authConfig = async (_parent, _args, context) =>
    authConfigFor(context, options.ai && (await instanceAiOn(context.db)), options.ai);

  return attachResolvers(extendedSchema, { Query: queries });
}

import {
  DeleteOutcome,
  OidcPairingErrorCode,
  PairingFailure,
  type ProviderSummary,
} from '@cubicecho/better-auth-oidc-pairing';
import { isAPIError } from 'better-auth/api';
import { extendSchema, GraphQLError, type GraphQLSchema, parse } from 'graphql';
import type { MutationResolvers, QueryResolvers } from '../../__generated__/resolvers.ts';
import type { Context } from '../core/context.ts';
import { AUTH_DEFAULTS } from '../core/defaults.ts';
import { SSO_SOURCES, type SsoSource, SsoSourceEnum, withEnums } from '../core/enums.ts';
import { attachResolvers } from '../graphql/attach-resolvers.ts';
import { ssoRedirectUri } from '../http/sso.ts';
import { hasUsers } from '../instance/settings.ts';

// Pairing the instance with OIDC providers from the app: paste the setup URL a
// provider gave you, and its button appears on the login page at once. The work
// is @cubicecho/better-auth-oidc-pairing's, through `auth.api`; this is the app's
// GraphQL over it. Several providers may be paired, up to
// `AUTH_DEFAULTS.oidcMaxProviders`, beside the environment's (OIDC_ISSUER),
// which is listed but changed only there.
//
// Who may pair is `mayChangeSignIn` (instance/settings.ts), which the plugin
// asks: an admin at any time, or anyone while nobody has an account, but only
// within the setup window that opens when the server starts. A stranger who
// could pair later could sign in as any address.
//
// Telos's own part of a pairing, the device client, is the plugin's
// `afterPair` and `afterUnpair` (sso/device-client.ts).

const SSO_SDL = parse(`
  "An OIDC provider this instance signs in with, as someone setting sign-in up sees it."
  type SsoProviderSetup {
    "The provider's id: the last part of its sign-in and callback paths."
    providerId: String!
    "What its login button says: OIDC_NAME, or the name in the setup URL."
    name: String!
    source: SsoSource!
    "The provider's issuer URL. Only for a caller who may pair."
    issuer: String
    "The redirect URI it signs in through: register it at the provider by hand for an OIDC_ISSUER setup."
    redirectUri: String!
  }

  "How sign-in through OIDC providers is set up, and whether the caller may change it."
  type SsoSetup {
    providers: [SsoProviderSetup!]!
    """
    Whether the caller may pair and unpair providers: an admin, or anyone while nobody has an account and
    the setup window is open. False with no accounts means the window has closed.
    """
    canPair: Boolean!
    "How many providers may be paired at once, beside the environment's."
    maxProviders: Int!
    """
    While nobody has an account: when pairing from the login page stops being allowed, a fixed time after
    the server started. Null once anyone has an account; an admin may pair at any time.
    """
    setupWindowEndsAt: DateTime
  }

  extend type Query {
    "Readable before signing in, so a new instance's login page can offer to set sign-in up."
    ssoSetup: SsoSetup!
  }

  extend type Mutation {
    """
    Pairs with the provider a setup URL names (\`<issuer>#setup=<token>&name=<name>\`), beside any already
    paired. Who may: see \`SsoSetup.canPair\`; FORBIDDEN otherwise, with \`extensions.reason\`
    SETUP_WINDOW_CLOSED when nobody has an account and the window has closed. CONFLICT with reason
    ALREADY_PAIRED for an issuer paired already, or TOO_MANY_PROVIDERS at \`maxProviders\`. BAD_USER_INPUT or
    TOO_MANY_REQUESTS, with the pairing failure as \`extensions.reason\`, when the provider would not pair.
    """
    pairSso(setupUrl: String!): SsoSetup!
    """
    Deletes a provider's clients at the provider (its device client too) and stops offering it on the login
    page. Same rule as pairSso. NOT_FOUND for an id no provider has; FORBIDDEN with reason SET_BY_ENVIRONMENT
    for the environment's provider.
    """
    unpairSso(providerId: String!): SsoSetup!
  }
`);

/** `extensions.reason` on a FORBIDDEN pairing when nobody has an account and the setup window has closed. */
export const SETUP_WINDOW_CLOSED = 'SETUP_WINDOW_CLOSED';

/** What deleting a client at the provider may say without it being worth a warning. */
const QUIET_OUTCOMES: readonly string[] = [DeleteOutcome.Removed, DeleteOutcome.AlreadyGone, DeleteOutcome.NotManaged];

/** The pairing failures a provider answered with, which say the setup URL or the provider was the trouble. */
const PAIRING_FAILURES: readonly string[] = Object.values(PairingFailure);

/** How the plugin's own refusals are answered, by its code. */
const REFUSAL_CODES: Partial<Record<string, string>> = {
  [OidcPairingErrorCode.NotAllowed]: 'FORBIDDEN',
  [OidcPairingErrorCode.AlreadyPaired]: 'CONFLICT',
  [OidcPairingErrorCode.TooManyProviders]: 'CONFLICT',
  // About a row, so NOT_FOUND, as for any row that is not there.
  [OidcPairingErrorCode.NoSuchProvider]: 'NOT_FOUND',
  // About the instance, not a row: changed in the environment, never here.
  [OidcPairingErrorCode.SetByEnvironment]: 'FORBIDDEN',
};

/** What a caller turned away is told once anyone has an account. */
const ADMIN_ONLY = 'Only an admin can change how people sign in.';
/** What a caller turned away is told when nobody has an account and the setup window has closed. */
const WINDOW_CLOSED =
  'Sign-in can be set up here only in the first minutes after the server starts. Restart the server to pair ' +
  'from this page, or sign in by link and pair from Settings.';

/**
 * Lists the providers, and whether the caller may change them.
 *
 * @param ctx The request: the plugin reads the caller's session from its headers.
 * @returns The plugin's answer for the caller.
 */
export async function listProviders(ctx: Context): Promise<{ canPair: boolean; providers: ProviderSummary[] }> {
  return ctx.auth.api.listOidcProviders({ headers: ctx.headers });
}

/**
 * The order providers are offered in: the environment's first, then by id. The protected-resource metadata
 * names their issuers in the same order (http/protected-resource.ts), so a device app that takes the first of
 * each gets one provider.
 */
export function byOffering(a: { providerId: string; source: string }, b: { providerId: string; source: string }) {
  const rank = (provider: { source: string }) => (provider.source === 'env' ? 0 : 1);
  return rank(a) - rank(b) || a.providerId.localeCompare(b.providerId);
}

/** The plugin's source as the enum's value. One this app does not know (a later plugin's) is fixed here, as ENV is. */
function sourceOf(provider: ProviderSummary): SsoSource {
  return (SSO_SOURCES as readonly string[]).includes(provider.source) ? (provider.source as SsoSource) : 'env';
}

/**
 * Answers `SsoSetup` for the caller.
 *
 * @param ctx The request.
 * @returns The providers, whether the caller may change them, and the setup window while nobody has an account.
 */
async function ssoSetup(ctx: Context) {
  const { canPair, providers } = await listProviders(ctx);
  return {
    providers: [...providers].sort(byOffering).map((provider) => ({
      providerId: provider.providerId,
      name: provider.name,
      source: sourceOf(provider),
      issuer: provider.issuer,
      redirectUri: ssoRedirectUri(provider.providerId),
    })),
    canPair,
    maxProviders: AUTH_DEFAULTS.oidcMaxProviders,
    setupWindowEndsAt: (await hasUsers(ctx.db)) ? null : ctx.auth.setupWindow.endsAt,
  };
}

/**
 * Turns the plugin's refusal into the app's error, with the plugin's code as `extensions.reason`.
 *
 * @param ctx The request.
 * @param error What the plugin threw.
 * @returns The error to throw.
 */
async function pairingError(ctx: Context, error: unknown): Promise<unknown> {
  if (!isAPIError(error)) return error;
  const reason = typeof error.body?.code === 'string' ? error.body.code : undefined;
  const message = error.body?.message ?? error.message;
  if (reason === OidcPairingErrorCode.NotAllowed) {
    // With no accounts, the only caller turned away is one who came after the window closed.
    return (await hasUsers(ctx.db))
      ? new GraphQLError(ADMIN_ONLY, { extensions: { code: 'FORBIDDEN', reason } })
      : new GraphQLError(WINDOW_CLOSED, { extensions: { code: 'FORBIDDEN', reason: SETUP_WINDOW_CLOSED } });
  }
  const code = reason === undefined ? undefined : REFUSAL_CODES[reason];
  if (code !== undefined) return new GraphQLError(message, { extensions: { code, reason } });
  if (reason !== undefined && PAIRING_FAILURES.includes(reason)) {
    const isRateLimited = reason === PairingFailure.RateLimited;
    return new GraphQLError(message, {
      extensions: { code: isRateLimited ? 'TOO_MANY_REQUESTS' : 'BAD_USER_INPUT', reason },
    });
  }
  return error;
}

/**
 * Adds `ssoSetup`, `pairSso` and `unpairSso` to the schema.
 *
 * @param schema The schema, which must already have a Mutation type.
 * @returns The extended schema.
 */
export function applySsoSetupExtension(schema: GraphQLSchema): GraphQLSchema {
  const extendedSchema = extendSchema(withEnums(schema, [SsoSourceEnum]), SSO_SDL);
  const queries: QueryResolvers = {};
  const mutations: MutationResolvers = {};

  queries.ssoSetup = (_parent, _args, context) => ssoSetup(context);

  mutations.pairSso = async (_parent, args, context) => {
    try {
      await context.auth.api.pairOidcProvider({ body: { setupUrl: args.setupUrl.trim() }, headers: context.headers });
    } catch (error) {
      throw await pairingError(context, error);
    }
    return ssoSetup(context);
  };

  mutations.unpairSso = async (_parent, args, context) => {
    try {
      const { deletedAtProvider } = await context.auth.api.unpairOidcProvider({
        body: { providerId: args.providerId },
        headers: context.headers,
      });
      if (!QUIET_OUTCOMES.includes(deletedAtProvider)) {
        // Forgotten anyway; the provider's admin can remove the client on their side.
        console.warn(`[sso] the provider did not delete the client for ${args.providerId}: ${deletedAtProvider}`);
      }
    } catch (error) {
      throw await pairingError(context, error);
    }
    return ssoSetup(context);
  };

  return attachResolvers(extendedSchema, { Query: queries, Mutation: mutations });
}

import type { DB } from '@telos/db';
import * as dbSchema from '@telos/db/schema';
import { and, eq, isNotNull } from 'drizzle-orm';
import { createRemoteJWKSet, decodeJwt, errors, type JWTPayload, jwtVerify } from 'jose';
import { oidcApiAudience } from '../core/config.ts';
import { AUTH_DEFAULTS } from '../core/defaults.ts';
import { errorMessage } from '../core/errors.ts';

// Access tokens an OIDC provider issued for Telos (RFC 9068), accepted as a
// bearer in place of a session. A device app such as Home Assistant runs the
// device flow (RFC 8628) at the provider, never in a browser here, and calls
// the API with the token it got back. The token is a person signing in, as a
// session is: it is mapped to the Telos account that signed in through the
// same provider, and only through that account's `accounts` row. Never by
// email: an address is something the provider's other clients can claim too,
// and a `sub` is the one thing the provider vouches for.
//
// Any provider sign-in offers may issue them: the environment's and every
// paired one. The providers are read per token from `sso_providers`, so a
// pairing is trusted at once and an unpaired provider's tokens stop at once,
// with no auth instance to rebuild. A token's unverified `iss` only picks
// which provider's keys to check it against; it is then verified with them.

/**
 * The signature algorithms a provider token may use: asymmetric ones only.
 * `none` would be no signature, and an HS* key would be a secret Telos does
 * not hold, so neither is ever accepted, whatever the provider advertises.
 */
export const PROVIDER_TOKEN_ALGORITHMS = [
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
  'EdDSA',
  'Ed25519',
] as const;

/** The `typ` header RFC 9068 gives a JWT access token. jose also accepts `application/at+jwt`. */
export const ACCESS_TOKEN_TYP = 'at+jwt';

/**
 * The claims a token must carry, beyond the issuer and audience checked by
 * value. Not `scope` or `client_id`: heautou leaves `scope` out for an API that
 * defines none, and which of its clients asked does not change who the person is.
 */
const REQUIRED_CLAIMS = ['sub', 'exp'];

/** What a provider's discovery document says that verifying a token needs. */
interface Discovery {
  /** The issuer exactly as the provider writes it, which is what its tokens' `iss` carry. */
  issuer: string;
  keys: ReturnType<typeof createRemoteJWKSet>;
  algorithms: string[];
}

/** A provider token that verified. */
export interface VerifiedProviderToken {
  /** The provider's id for the person. */
  sub: string;
  /** When the token stops being good. */
  expiresAt: Date;
}

/** A provider token that verified, and the provider it came from. */
export interface VerifiedToken extends VerifiedProviderToken {
  /** The pairing plugin's id for the provider, which its accounts rows carry. */
  providerId: string;
}

/** Verifies provider access tokens from whichever provider sign-in offers. */
export interface ProviderTokens {
  /**
   * Checks a token against the provider its issuer names, if sign-in offers one.
   *
   * @param token The bearer, as sent.
   * @returns What it says and which provider issued it, or null when it is not good for any reason.
   */
  verify(token: string): Promise<VerifiedToken | null>;
}

/** Verifies provider access tokens for one issuer and one audience. */
export interface IssuerTokens {
  /** The issuer tokens must come from. */
  readonly issuer: string;
  /** The audience tokens must be for. */
  readonly audience: string;
  /**
   * Checks a token's signature, issuer, audience, `typ` and lifetime.
   *
   * @param token The bearer, as sent.
   * @returns What it says, or null when it is not good for any reason.
   */
  verify(token: string): Promise<VerifiedProviderToken | null>;
}

/**
 * Whether a bearer has a JWT's shape: three base64url parts. A better-auth
 * session token has no dots, so this tells the two apart without a lookup.
 *
 * @param token The bearer.
 * @returns true for something that may be a JWT.
 */
export function looksLikeJwt(token: string): boolean {
  return /^[\w-]+\.[\w-]+\.[\w-]*$/.test(token);
}

/**
 * Builds the verifier for one provider. Its discovery document and keys are
 * fetched on the first token and kept; the keys are refetched when a token
 * names one they do not have, which is how a provider's key rotation reaches
 * here.
 *
 * @param issuer A provider's issuer.
 * @param audience Telos's API audience (config.ts `oidcApiAudience`).
 * @returns The verifier.
 */
export function createIssuerTokens(issuer: string, audience: string): IssuerTokens {
  let discovery: Promise<Discovery> | undefined;
  const discovered = (): Promise<Discovery> => {
    discovery ??= discover(issuer).catch((error: unknown) => {
      // Not kept: a provider that was down a moment ago may be up for the next token.
      discovery = undefined;
      throw error;
    });
    return discovery;
  };

  return {
    issuer,
    audience,
    async verify(token) {
      let found: Discovery;
      try {
        found = await discovered();
      } catch (error) {
        console.warn(
          `[auth] cannot read ${issuer}'s discovery document, so its access tokens are refused:`,
          errorMessage(error),
        );
        return null;
      }
      try {
        const { payload } = await jwtVerify(token, found.keys, {
          issuer: found.issuer,
          audience,
          typ: ACCESS_TOKEN_TYP,
          algorithms: found.algorithms,
          clockTolerance: AUTH_DEFAULTS.providerTokenClockToleranceSeconds,
          requiredClaims: REQUIRED_CLAIMS,
        });
        return verified(payload);
      } catch (error) {
        // A token that fails a check is a refusal, not a fault: say nothing.
        // Anything else (the keys could not be fetched) is worth a line.
        if (!(error instanceof errors.JOSEError) || error instanceof errors.JWKSTimeout) {
          console.warn(`[auth] could not check an access token from ${issuer}:`, errorMessage(error));
        }
        return null;
      }
    },
  };
}

/**
 * Reads the provider's discovery document: where its keys are, and which
 * algorithms it signs with, narrowed to `PROVIDER_TOKEN_ALGORITHMS`.
 *
 * @param issuer The issuer, as configured.
 * @returns What verifying needs.
 * @throws When the document cannot be read, names another issuer, or has no keys.
 */
async function discover(issuer: string): Promise<Discovery> {
  const timeout = AUTH_DEFAULTS.providerTokenFetchTimeoutMs;
  const response = await fetch(`${issuer}/.well-known/openid-configuration`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new Error(`discovery answered ${response.status}`);
  const document = (await response.json()) as Record<string, unknown>;
  const named = typeof document.issuer === 'string' ? document.issuer : '';
  // A document naming another issuer would hand us someone else's keys.
  if (named.replace(/\/+$/, '') !== issuer.replace(/\/+$/, '')) {
    throw new Error(`discovery names another issuer (${named || 'none'})`);
  }
  if (typeof document.jwks_uri !== 'string' || !URL.canParse(document.jwks_uri)) {
    throw new Error('discovery has no jwks_uri');
  }
  const allowed: readonly string[] = PROVIDER_TOKEN_ALGORITHMS;
  const advertised = Array.isArray(document.id_token_signing_alg_values_supported)
    ? document.id_token_signing_alg_values_supported.filter((alg): alg is string => typeof alg === 'string')
    : [];
  const algorithms = advertised.filter((alg) => allowed.includes(alg));
  return {
    issuer: named,
    keys: createRemoteJWKSet(new URL(document.jwks_uri), { timeoutDuration: timeout }),
    // A provider that advertises none signs with RS256, which OIDC makes every provider support.
    algorithms: algorithms.length > 0 ? algorithms : ['RS256'],
  };
}

function verified(payload: JWTPayload): VerifiedProviderToken | null {
  if (typeof payload.sub !== 'string' || payload.sub === '' || typeof payload.exp !== 'number') return null;
  return { sub: payload.sub, expiresAt: new Date(payload.exp * 1000) };
}

function trimmed(issuer: string): string {
  return issuer.replace(/\/+$/, '');
}

/**
 * The issuer a token names, unverified: only to pick the keys to verify it with.
 *
 * @param token The bearer.
 * @returns Its `iss`, or null when it has none or is not a JWT.
 */
function claimedIssuer(token: string): string | null {
  try {
    const { iss } = decodeJwt(token);
    return typeof iss === 'string' && iss !== '' ? iss : null;
  } catch {
    return null;
  }
}

/**
 * Builds the verifier for every provider sign-in offers.
 *
 * @param db The database the pairing plugin keeps its providers in.
 * @returns The verifier. Each issuer's discovery document and keys are kept between tokens.
 */
export function createProviderTokens(db: DB): ProviderTokens {
  // By audience and issuer: the audience is read per token, as the metadata reads it per request.
  const byIssuer = new Map<string, IssuerTokens>();
  return {
    async verify(token) {
      const iss = claimedIssuer(token);
      if (iss === null) return null;
      const providers = await db
        .select({ providerId: dbSchema.ssoProviders.providerId, issuer: dbSchema.ssoProviders.issuer })
        .from(dbSchema.ssoProviders)
        // A row with no source is not the pairing plugin's, so sign-in does not offer it.
        .where(isNotNull(dbSchema.ssoProviders.source));
      const provider = providers.find((row: { issuer: string }) => trimmed(row.issuer) === trimmed(iss));
      if (!provider) return null;
      const audience = oidcApiAudience();
      const key = `${audience} ${provider.issuer}`;
      let tokens = byIssuer.get(key);
      if (!tokens) {
        tokens = createIssuerTokens(provider.issuer, audience);
        byIssuer.set(key, tokens);
      }
      const verified = await tokens.verify(token);
      return verified ? { ...verified, providerId: provider.providerId } : null;
    },
  };
}

/**
 * The Telos account a provider's `sub` signed in as: the one whose `accounts`
 * row for that provider has it. A person who has never signed in to Telos
 * through the provider has none, and must once, in a browser, first.
 *
 * @param db The database.
 * @param providerId The provider's id, which its accounts rows carry.
 * @param sub The provider's id for the person.
 * @returns The user's id, or null.
 */
export async function userForSubject(db: DB, providerId: string, sub: string): Promise<string | null> {
  const [row] = await db
    .select({ userId: dbSchema.users.id })
    .from(dbSchema.accounts)
    .innerJoin(dbSchema.users, eq(dbSchema.users.id, dbSchema.accounts.userId))
    .where(and(eq(dbSchema.accounts.providerId, providerId), eq(dbSchema.accounts.accountId, sub)))
    .limit(1);
  return row?.userId ?? null;
}

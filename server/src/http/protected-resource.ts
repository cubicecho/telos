import type { DB } from '@telos/db';
import * as dbSchema from '@telos/db/schema';
import { isNotNull } from 'drizzle-orm';
import type { Express } from 'express';
import { oidcApiAudience, serverUrl } from '../core/config.ts';
import type { Actor } from '../core/context.ts';
import { byOffering } from '../sso/resolvers.ts';

// OAuth 2.0 Protected Resource Metadata (RFC 9728): how a client that holds no
// credential yet (a device app such as Home Assistant) learns which
// authorization servers issue tokens for this API, and which audience to ask
// for. The authorization servers are the OIDC providers sign-in offers (the
// environment's and the paired ones), read per request from the pairing
// plugin's table, so pairing one shows here at once.

/** The well-known path RFC 9728 names. */
export const PROTECTED_RESOURCE_PATH = '/.well-known/oauth-protected-resource';

/** What the metadata document says. */
export interface ProtectedResourceMetadata {
  /** The API audience a token must be issued for. */
  resource: string;
  /** The providers' issuers, or none while there is no provider. */
  authorization_servers: string[];
  bearer_methods_supported: ['header'];
  resource_name: string;
}

/**
 * The issuers of the providers sign-in offers.
 *
 * @param db The database.
 * @returns Each provider's issuer, in the order `authConfig.ssoProviders` lists them.
 */
async function providerIssuers(db: DB): Promise<string[]> {
  const rows: { providerId: string; source: string | null; issuer: string }[] = await db
    .select({
      providerId: dbSchema.ssoProviders.providerId,
      source: dbSchema.ssoProviders.source,
      issuer: dbSchema.ssoProviders.issuer,
    })
    .from(dbSchema.ssoProviders)
    // A row with no source is not the pairing plugin's, so sign-in does not offer it.
    .where(isNotNull(dbSchema.ssoProviders.source));
  return rows
    .map((row) => ({ ...row, source: row.source ?? '' }))
    .sort(byOffering)
    .map((row) => row.issuer);
}

/**
 * The metadata, as it stands now.
 *
 * @param db The database the providers are kept in.
 * @returns The document.
 */
export async function protectedResourceMetadata(db: DB): Promise<ProtectedResourceMetadata> {
  return {
    resource: oidcApiAudience(),
    authorization_servers: await providerIssuers(db),
    bearer_methods_supported: ['header'],
    resource_name: 'Telos',
  };
}

/**
 * Serves the metadata at the well-known path, and at that path followed by
 * the resource's own path (`/.well-known/oauth-protected-resource/graphql`),
 * which is where RFC 9728 §3.1 has a client look for a resource with a path.
 *
 * @param app The Express app. Mount before the web client's fallback, which would answer both.
 * @param db The database the providers are kept in.
 */
export function mountProtectedResource(app: Express, db: DB): void {
  const paths = [PROTECTED_RESOURCE_PATH];
  const resourcePath = URL.canParse(oidcApiAudience()) ? new URL(oidcApiAudience()).pathname : '/';
  if (resourcePath !== '/') paths.push(`${PROTECTED_RESOURCE_PATH}${resourcePath.replace(/\/+$/, '')}`);
  app.get(paths, (_req, res, next) => {
    protectedResourceMetadata(db).then((metadata) => res.json(metadata), next);
  });
}

/**
 * The `WWW-Authenticate` challenge for a request whose bearer was refused,
 * while there is a provider to get a good one from (RFC 6750 §3, RFC 9728 §5.1).
 *
 * GraphQL answers a refused credential with HTTP 200 and UNAUTHENTICATED on the
 * field, never 401, so this rides on that 200: it is how a device app holding
 * an expired or wrong token finds where to get another.
 *
 * @param db The database the providers are kept in.
 * @param headers The request's headers.
 * @param actor Who the request resolved to.
 * @returns The header's value, or null when there is nothing to say.
 */
export async function bearerChallenge(db: DB, headers: Headers, actor: Actor): Promise<string | null> {
  if (actor.kind !== 'anonymous') return null;
  if (!headers.get('authorization')?.startsWith('Bearer ')) return null;
  if ((await providerIssuers(db)).length === 0) return null;
  return `Bearer error="invalid_token", resource_metadata="${serverUrl()}${PROTECTED_RESOURCE_PATH}"`;
}

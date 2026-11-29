import {
  DeleteOutcome,
  deleteClient,
  type PairedEvent,
  ProviderSource,
  type UnpairedEvent,
} from '@cubicecho/better-auth-oidc-pairing';
import type { DB } from '@telos/db';
import * as dbSchema from '@telos/db/schema';
import { eq } from 'drizzle-orm';
import { oidcDeviceClientId, serverUrl } from '../core/config.ts';
import { AUTH_DEFAULTS } from '../core/defaults.ts';

// The public client device apps (Home Assistant) run the device flow with
// (RFC 8628), one per paired provider. When a provider's discovery document
// offers the device flow, pairing registers it beside Telos's own client, with
// the same setup token (the pairing plugin's `afterPair`), and keeps it in
// `sso_device_clients` under the provider's id. Unpairing deletes it at the
// provider (RFC 7592) and forgets it (`afterUnpair`).
//
// A provider that allows the setup token once refuses the second registration,
// and one that holds no device client refuses it too: the pairing goes on
// without one, as it always has. Nothing here ever fails a pairing.
//
// The provider may hold the client's device flow back until its admin turns it
// on: heautou does, and removes the client when they turn it off. So a device
// client is told to device apps (`authConfig.ssoProviders[].deviceClientId`)
// only while its registration lists the device code grant, asked at most every
// AUTH_DEFAULTS.deviceClientCheckSeconds, because `authConfig` is read signed
// out. The environment's provider's device client is OIDC_DEVICE_CLIENT_ID.

/** The device code grant (RFC 8628). */
export const DEVICE_CODE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

/** What deleting a client at the provider may say without it being worth a warning. */
const QUIET_OUTCOMES: readonly string[] = [DeleteOutcome.Removed, DeleteOutcome.AlreadyGone, DeleteOutcome.NotManaged];

/** A device client as the provider registered it. */
export interface DeviceClient {
  clientId: string;
  registrationAccessToken: string | null;
  registrationClientUri: string | null;
}

interface Checked {
  hasDeviceFlow: boolean;
  /** When to ask again, in epoch milliseconds. */
  until: number;
}

/** The remembered answers, by registration client URI. */
const checked = new Map<string, Checked>();

/** The provider calls' settings, for the plugin's protocol functions. */
const PROVIDER_SETTINGS = { providerTimeoutMs: AUTH_DEFAULTS.oidcPairingTimeoutMs };

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

/**
 * Whether a discovery document offers the device flow, so a device client is worth asking for.
 *
 * @param document The provider's discovery document.
 * @returns True when it names a device authorization endpoint and, if it lists its grants, the device code grant.
 */
export function offersDeviceFlow(document: Readonly<Record<string, unknown>>): boolean {
  const grants = Array.isArray(document.grant_types_supported) ? document.grant_types_supported : null;
  return (
    text(document.device_authorization_endpoint) !== null && (grants === null || grants.includes(DEVICE_CODE_GRANT))
  );
}

/** What Telos asks its device client to be registered as: public, no redirect, the device flow. */
function deviceClientMetadata() {
  return {
    client_name: 'Telos devices',
    client_uri: serverUrl(),
    redirect_uris: [],
    token_endpoint_auth_method: 'none',
    grant_types: [DEVICE_CODE_GRANT, 'refresh_token'],
    response_types: [],
  };
}

/**
 * Registers a device client at a provider's registration endpoint.
 *
 * @param endpoint The registration endpoint, from the discovery document the pairing checked.
 * @param token The setup URL's initial access token. Sent only there, never stored or logged.
 * @returns The client, or null when the provider registered none.
 */
async function register(endpoint: string, token: string): Promise<DeviceClient | null> {
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(deviceClientMetadata()),
      signal: AbortSignal.timeout(AUTH_DEFAULTS.oidcPairingTimeoutMs),
    });
  } catch {
    console.warn('[sso] Could not reach the OIDC provider to register a device client');
    return null;
  }
  if (!response.ok) {
    console.warn(`[sso] The OIDC provider answered ${response.status} to registering a device client`);
    return null;
  }
  const body: unknown = await response.json().catch(() => null);
  const fields = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const clientId = text(fields.client_id);
  if (!clientId) return null;
  return {
    clientId,
    registrationAccessToken: text(fields.registration_access_token),
    registrationClientUri: text(fields.registration_client_uri),
  };
}

/**
 * Keeps a provider's device client, replacing any it had.
 *
 * @param db The database, or a transaction.
 * @param providerId The provider it was registered beside.
 * @param client The client.
 */
export async function saveDeviceClient(db: DB, providerId: string, client: DeviceClient): Promise<void> {
  const values = { providerId, ...client };
  await db
    .insert(dbSchema.ssoDeviceClients)
    .values(values)
    .onConflictDoUpdate({ target: dbSchema.ssoDeviceClients.providerId, set: client });
}

/**
 * The pairing plugin's `afterPair`: registers the provider's device client when it offers the device
 * flow, and keeps it. Never throws, so a provider that won't hold one never undoes the pairing.
 *
 * @param db The database.
 * @param event The pairing, setup token and discovery document included.
 */
export async function registerDeviceClient(db: DB, event: PairedEvent): Promise<void> {
  if (!offersDeviceFlow(event.provider.document)) return;
  const client = await register(event.provider.registrationEndpoint, event.setup.token);
  if (client === null) return;
  try {
    await saveDeviceClient(db, event.providerId, client);
  } catch (error) {
    // Nothing would point at it, so it goes too.
    console.warn('[sso] Could not keep the device client, so it is deleted at the provider:', error);
    await deleteClient(client, PROVIDER_SETTINGS);
  }
}

/**
 * The pairing plugin's `afterUnpair`: deletes the provider's device client at the provider and forgets it.
 *
 * @param db The database.
 * @param event The unpaired provider.
 */
export async function forgetDeviceClient(db: DB, event: Pick<UnpairedEvent, 'providerId'>): Promise<void> {
  const [row] = await db
    .select()
    .from(dbSchema.ssoDeviceClients)
    .where(eq(dbSchema.ssoDeviceClients.providerId, event.providerId));
  if (!row) return;
  const outcome = await deleteClient(row, PROVIDER_SETTINGS);
  if (!QUIET_OUTCOMES.includes(outcome)) {
    // Forgotten anyway; the provider's admin can remove the client on their side.
    console.warn(`[sso] the provider did not delete the device client for ${event.providerId}: ${outcome}`);
  }
  await db.delete(dbSchema.ssoDeviceClients).where(eq(dbSchema.ssoDeviceClients.providerId, event.providerId));
  if (row.registrationClientUri) checked.delete(row.registrationClientUri);
}

/**
 * Asks the provider whether a device client has the device flow now.
 *
 * @param uri Its registration client URI.
 * @param token Its registration access token.
 * @returns True when its registration lists the device code grant. False when
 *   it does not, the client is gone, or the provider can't be reached.
 */
async function hasDeviceFlow(uri: string, token: string): Promise<boolean> {
  try {
    const response = await fetch(uri, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(AUTH_DEFAULTS.oidcPairingTimeoutMs),
    });
    if (!response.ok) return false;
    const body: unknown = await response.json();
    const grants = body && typeof body === 'object' ? (body as { grant_types?: unknown }).grant_types : undefined;
    return Array.isArray(grants) && grants.includes(DEVICE_CODE_GRANT);
  } catch {
    return false;
  }
}

/**
 * The device client to tell device apps about, for one provider.
 *
 * @param db The database.
 * @param provider The provider, as the pairing plugin lists it.
 * @param now The clock, in epoch milliseconds.
 * @returns For the environment's provider, `OIDC_DEVICE_CLIENT_ID`. For a
 *   paired one, the device client pairing registered while it has the device
 *   flow. Otherwise null.
 */
export async function deviceClientIdFor(
  db: DB,
  provider: { providerId: string; source: string },
  now = Date.now(),
): Promise<string | null> {
  if (provider.source === ProviderSource.Env) return oidcDeviceClientId();
  const [row] = await db
    .select()
    .from(dbSchema.ssoDeviceClients)
    .where(eq(dbSchema.ssoDeviceClients.providerId, provider.providerId));
  const uri = row?.registrationClientUri;
  const token = row?.registrationAccessToken;
  if (!row || !uri || !token) return null;
  let answer = checked.get(uri);
  if (answer === undefined || answer.until <= now) {
    answer = {
      hasDeviceFlow: await hasDeviceFlow(uri, token),
      until: now + AUTH_DEFAULTS.deviceClientCheckSeconds * 1000,
    };
    checked.set(uri, answer);
  }
  return answer.hasDeviceFlow ? row.clientId : null;
}

/** Forgets every remembered answer, so the next read asks the provider. For tests. */
export function forgetDeviceClientChecks(): void {
  checked.clear();
}

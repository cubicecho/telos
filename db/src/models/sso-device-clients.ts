import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * The public client a pairing registered beside a paired provider's own, with the same setup token, for
 * device apps (Home Assistant) to run the device flow with (RFC 8628): one row per provider, or none when
 * the provider offered no device flow or would not register one. Written by the pairing plugin's
 * `afterPair` and the boot migration, deleted by its `afterUnpair` (server/src/sso/device-client.ts).
 *
 * Keyed by the provider's id rather than referencing `sso_providers`: the plugin deletes the provider row
 * before `afterUnpair` runs, and a cascade would take the registration credentials with it before the client
 * could be deleted at the provider. The registration access token is a credential, which is why the table is
 * not in the GraphQL schema (SERVER_TABLES).
 */
export const ssoDeviceClients = pgTable('sso_device_clients', {
  providerId: text('provider_id').primaryKey(),
  clientId: text('client_id').notNull(),
  // RFC 7592: what reads the client's registration (is its device flow on?) and deletes it.
  registrationAccessToken: text('registration_access_token'),
  registrationClientUri: text('registration_client_uri'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A device client row as read. */
export type SsoDeviceClient = typeof ssoDeviceClients.$inferSelect;

import { sql } from 'drizzle-orm';
import { check, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// Where a pairing was kept before the providers moved to `sso_providers`: one
// row or none. Only the boot migration (server/src/sso/migrate.ts) reads it,
// moves the pairing (and its device client) over and empties it. Kept for one
// release so an instance that skips this one still moves; a later migration
// drops it. Credentials, so not in the GraphQL schema.
export const oidcSettings = pgTable(
  'oidc_settings',
  {
    id: text('id').primaryKey().default('oidc'),
    issuer: text('issuer').notNull(),
    clientId: text('client_id').notNull(),
    clientSecret: text('client_secret'),
    // How the secret is sent to the token endpoint.
    clientAuth: text('client_auth').notNull().default('client_secret_basic'),
    // What the login page's button calls the provider.
    name: text('name').notNull(),
    // RFC 7592: what updates or deletes the registration at the provider.
    registrationAccessToken: text('registration_access_token'),
    registrationClientUri: text('registration_client_uri'),
    // The public client registered beside it for device apps (Home Assistant)
    // to use the device flow with, and what reads or deletes it (RFC 7592).
    // Null when the provider registered none.
    deviceClientId: text('device_client_id'),
    deviceRegistrationAccessToken: text('device_registration_access_token'),
    deviceRegistrationClientUri: text('device_registration_client_uri'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('oidc_settings_singleton', sql`${t.id} = 'oidc'`)],
);

export type OidcSettings = typeof oidcSettings.$inferSelect;

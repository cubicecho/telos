import { db } from '@telos/db';
import { aiAvailable } from '../core/config.ts';
import { createSchema } from './build-schema.ts';

// The auth instance is not built here: index.ts builds it once migrations have
// run and the old pairing has moved (sso/migrate.ts), with the environment's provider.
const ai = aiAvailable();
const { schema, entities } = createSchema(db, { ai });

export { ai, schema, entities };

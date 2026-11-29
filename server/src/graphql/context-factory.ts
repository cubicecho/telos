import type { DB } from '@telos/db';
import { defineAbilitiesFor } from '../auth/abilities.ts';
import { type ActorOptions, resolveActor } from '../auth/actor.ts';
import type { Auth } from '../auth/better-auth.ts';
import type { RateLimiter } from '../auth/rate-limit.ts';
import { type Context, UNKNOWN_IP } from '../core/context.ts';
import { createLoaders } from './loaders.ts';

/**
 * Builds a request's context from its headers. Both doors — /graphql and /mcp —
 * use this one, so a caller is the same actor whichever it came through.
 * Loaders are built per request: their batching is only ever valid within one
 * request, and their cache must not outlive it. The auth instance is built once,
 * at boot: pairing an OIDC provider writes a row it reads, and never replaces
 * it. The limiter is one per process, shared by every request, so the sign-in
 * throttle counts across them.
 */
export function createContextFactory(db: DB, auth: Auth, limiter: RateLimiter, options: ActorOptions) {
  return async (headers: Headers, ip: string = UNKNOWN_IP): Promise<Context> => {
    const actor = await resolveActor(auth, db, headers, options);
    return {
      db,
      auth,
      userId: actor.userId,
      actor,
      ability: defineAbilitiesFor(actor),
      loaders: createLoaders(db),
      headers,
      ip,
      limiter,
    };
  };
}

export type ContextFactory = ReturnType<typeof createContextFactory>;

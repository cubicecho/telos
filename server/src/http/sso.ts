import type { Express, Request, Response } from 'express';
import type { Auth } from '../auth/better-auth.ts';
import { appLink, serverUrl } from '../core/config.ts';
import { toHeaders } from './headers.ts';

// The two legs of an OIDC sign-in that cannot be GraphQL, because the browser
// has to be sent somewhere: out to the provider, and back from it. Both are the
// pairing plugin's routes on better-auth's handler; this file only carries them
// over HTTP.
//
// The plugin ends the callback on the app's /auth/sso with a one-time token
// instead of a session cookie, which the app swaps for a bearer session over
// GraphQL (`verifyOneTimeToken`).

/** better-auth's routes, where Express hands them over. */
const AUTH_BASE_PATH = '/api/auth';
/** Where a login button sends the browser: `${SSO_SIGN_IN_PATH}/<providerId>`. */
export const SSO_SIGN_IN_PATH = `${AUTH_BASE_PATH}/oidc-pairing/sign-in`;
/** Where a provider sends the browser back: `${SSO_CALLBACK_PATH}/<providerId>`, the redirect URI it registered. */
export const SSO_CALLBACK_PATH = `${AUTH_BASE_PATH}/sso/callback`;

/** The login page, which reads `?error=` and says signing in failed. */
const FAILED_PATH = '/login';
/** What the login page is told when the hop to better-auth itself failed. */
const SIGN_IN_FAILED = 'sign_in_failed';

/**
 * Where a login button sends the browser for a provider.
 *
 * @param providerId The provider's id.
 * @returns The path, on this server's origin (`SERVER_URL`), which in development is not the app's.
 */
export function ssoSignInPath(providerId: string): string {
  return `${SSO_SIGN_IN_PATH}/${encodeURIComponent(providerId)}`;
}

/**
 * The redirect URI a provider signs in through: its callback, under better-auth's base URL.
 *
 * @param providerId The provider's id.
 * @returns The URI, which the plugin registers for a paired provider and an operator registers for the environment's.
 */
export function ssoRedirectUri(providerId: string): string {
  return `${serverUrl()}${SSO_CALLBACK_PATH}/${encodeURIComponent(providerId)}`;
}

/**
 * Mounts the start and callback routes.
 *
 * @param app The Express app. Mount before the web client's fallback, which would answer both.
 * @param auth The auth instance, whose handler serves both.
 */
export function mountSso(app: Express, auth: Auth): void {
  for (const path of [`${SSO_SIGN_IN_PATH}/:providerId`, `${SSO_CALLBACK_PATH}/:providerId`]) {
    app.get(path, (req, res) => {
      void forward(auth, req, res).catch((error: unknown) => fail(res, error));
    });
  }
}

/**
 * Hands a browser request to better-auth, and carries its redirect back.
 *
 * @param auth The auth instance.
 * @param req The request.
 * @param res Answered with better-auth's redirect.
 */
async function forward(auth: Auth, req: Request, res: Response): Promise<void> {
  // Both routes are this server's, which in development is not the app's origin.
  const request = new globalThis.Request(new URL(req.originalUrl, serverUrl()), {
    method: 'GET',
    headers: toHeaders(req.headers),
  });
  const response = await auth.handler(request);
  const location = response.headers.get('location');
  if (!location) throw new Error(`better-auth answered ${response.status} with no redirect`);
  for (const cookie of response.headers.getSetCookie()) res.append('set-cookie', cookie);
  res.redirect(302, location);
}

/** Back to the login page, which says that signing in failed. */
function fail(res: Response, error: unknown): void {
  console.error(`[auth] OIDC ${SIGN_IN_FAILED}:`, error);
  if (res.headersSent) return;
  res.redirect(302, `${appLink(FAILED_PATH)}?error=${SIGN_IN_FAILED}`);
}

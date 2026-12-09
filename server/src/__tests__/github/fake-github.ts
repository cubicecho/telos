import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';

// A stand-in for GitHub's API on a loopback port. `GET /user` says whose a token is, and lists a classic
// token's scopes in `x-oauth-scopes`, as GitHub does; a fine-grained token lists none. Point the server at
// it with `GITHUB_API_URL`.

/** A token the fake knows: whose it is, and its scopes, or undefined for a fine-grained token. */
export interface FakeToken {
  login: string;
  scopes?: string[] | undefined;
}

export interface FakeGithub {
  /** The API's base URL, to set as `GITHUB_API_URL`. */
  url: string;
  /** The tokens it accepts. Any other is refused with 401. */
  tokens: Map<string, FakeToken>;
  close(): Promise<void>;
}

/**
 * Starts a fake GitHub.
 *
 * @returns It, listening on 127.0.0.1.
 */
export async function startFakeGithub(): Promise<FakeGithub> {
  const app = express();
  const server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const fake: FakeGithub = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    tokens: new Map(),
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };

  /** The token a request carries, if the fake knows it. */
  function tokenOf(authorization: string | undefined): FakeToken | undefined {
    return fake.tokens.get(String(authorization).replace(/^(token|bearer) /i, ''));
  }

  app.get('/user', (req, res) => {
    const token = tokenOf(req.headers.authorization);
    if (!token) {
      res.status(401).json({ message: 'Bad credentials' });
      return;
    }
    if (token.scopes) res.setHeader('x-oauth-scopes', token.scopes.join(', '));
    res.json({ login: token.login });
  });

  return fake;
}

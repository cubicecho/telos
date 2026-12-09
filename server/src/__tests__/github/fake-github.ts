import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { buildSchema, graphql } from 'graphql';

// A stand-in for GitHub's API on a loopback port. Point the server at it with `GITHUB_API_URL`.
//
// - `GET /user` says whose a token is, and lists a classic token's scopes in `x-oauth-scopes`, as GitHub
//   does; a fine-grained token lists none.
// - `POST /graphql` answers from a slice of GitHub's schema: the fields src/github/client.ts asks for, no
//   more, served from `projects`. Codegen holds the client's operations to GitHub's real schema; this
//   runs them.

/** A single-select option: a lane, when its field is the lanes' field. */
export interface FakeOption {
  id: string;
  name: string;
}

/** An item on a fake project. */
export interface FakeItem {
  id: string;
  archived: boolean;
  /** Its option on each single-select field, by field name. */
  values: Record<string, string>;
  content: {
    __typename: 'DraftIssue' | 'Issue' | 'PullRequest';
    id: string;
    title: string;
    body: string;
    url?: string;
  };
}

/** A fake project: its single-select fields, and its items in order. */
export interface FakeProject {
  id: string;
  number: number;
  title: string;
  /** The user or organization that owns it. */
  owner: string;
  closed: boolean;
  fields: Array<{ id: string; name: string; options: FakeOption[] }>;
  items: FakeItem[];
}

const SLICE = buildSchema(`
  interface Node { id: ID! }
  type Query { viewer: User! node(id: ID!): Node }
  type User { login: String! projectsV2(first: Int): ProjectV2Connection! organizations(first: Int): OrganizationConnection! }
  type Organization { login: String! projectsV2(first: Int): ProjectV2Connection! }
  type OrganizationConnection { nodes: [Organization] }
  type ProjectV2Connection { nodes: [ProjectV2] }
  type ProjectV2 implements Node {
    id: ID! title: String! number: Int! url: String! closed: Boolean!
    fields(first: Int): ProjectV2FieldConfigurationConnection!
    items(first: Int, after: String, archivedStates: [ProjectV2ItemArchivedState!]): ProjectV2ItemConnection!
  }
  enum ProjectV2ItemArchivedState { ARCHIVED NOT_ARCHIVED }
  union ProjectV2FieldConfiguration = ProjectV2SingleSelectField | ProjectV2Field
  type ProjectV2FieldConfigurationConnection { nodes: [ProjectV2FieldConfiguration] }
  type ProjectV2Field { id: ID! name: String! }
  type ProjectV2SingleSelectField { id: ID! name: String! options: [ProjectV2SingleSelectFieldOption!]! }
  type ProjectV2SingleSelectFieldOption { id: String! name: String! }
  type ProjectV2ItemConnection { pageInfo: PageInfo! nodes: [ProjectV2Item] }
  type PageInfo { hasNextPage: Boolean! endCursor: String }
  type ProjectV2Item implements Node {
    id: ID! isArchived: Boolean!
    fieldValueByName(name: String!): ProjectV2ItemFieldValue
    content: ProjectV2ItemContent
  }
  union ProjectV2ItemFieldValue = ProjectV2ItemFieldSingleSelectValue | ProjectV2ItemFieldTextValue
  type ProjectV2ItemFieldSingleSelectValue { optionId: String }
  type ProjectV2ItemFieldTextValue { text: String }
  union ProjectV2ItemContent = DraftIssue | Issue | PullRequest
  type DraftIssue { id: ID! title: String! body: String! }
  type Issue { id: ID! title: String! body: String! url: String! }
  type PullRequest { id: ID! title: String! body: String! url: String! }
`);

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
  /** Every project, whoever owns it. A token's viewer sees its own and its organizations'. */
  projects: FakeProject[];
  /** The organizations each login belongs to. */
  organizations: Map<string, string[]>;
  /** How many items a page holds at most, whatever the client asks: small, to test paging. */
  pageSize: number;
  /** How many GraphQL requests it has answered. */
  requests: number;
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
    projects: [],
    organizations: new Map(),
    pageSize: 100,
    requests: 0,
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

  app.post('/graphql', express.json(), async (req, res) => {
    const token = tokenOf(req.headers.authorization);
    if (!token) {
      res.status(401).json({ message: 'Bad credentials' });
      return;
    }
    fake.requests += 1;
    const result = await graphql({
      schema: SLICE,
      source: req.body.query,
      variableValues: req.body.variables,
      rootValue: rootFor(token.login),
    });
    res.json(result);
  });

  /** The project nodes a login can read: its own and its organizations'. */
  function visible(login: string): FakeProject[] {
    const owners = [login, ...(fake.organizations.get(login) ?? [])];
    return fake.projects.filter((project) => owners.includes(project.owner));
  }

  function projectNode(project: FakeProject) {
    return {
      __typename: 'ProjectV2',
      id: project.id,
      title: project.title,
      number: project.number,
      url: `https://github.com/users/${project.owner}/projects/${project.number}`,
      closed: project.closed,
      fields: () => ({
        nodes: project.fields.map((field) => ({ __typename: 'ProjectV2SingleSelectField', ...field })),
      }),
      items: (args: { first?: number; after?: string; archivedStates?: string[] }) => {
        const states = args.archivedStates ?? ['NOT_ARCHIVED'];
        const listed = project.items.filter((item) => states.includes(item.archived ? 'ARCHIVED' : 'NOT_ARCHIVED'));
        const start = args.after ? Number(args.after) : 0;
        const end = start + Math.min(args.first ?? fake.pageSize, fake.pageSize);
        return {
          pageInfo: { hasNextPage: end < listed.length, endCursor: String(end) },
          nodes: listed.slice(start, end).map((item) => ({
            __typename: 'ProjectV2Item',
            id: item.id,
            isArchived: item.archived,
            fieldValueByName: ({ name }: { name: string }) =>
              name in item.values
                ? { __typename: 'ProjectV2ItemFieldSingleSelectValue', optionId: item.values[name] }
                : null,
            content: item.content,
          })),
        };
      },
    };
  }

  function connection(projects: FakeProject[]) {
    return () => ({ nodes: projects.map(projectNode) });
  }

  function rootFor(login: string) {
    return {
      viewer: {
        login,
        projectsV2: connection(visible(login).filter((project) => project.owner === login)),
        organizations: () => ({
          nodes: (fake.organizations.get(login) ?? []).map((organization) => ({
            login: organization,
            projectsV2: connection(fake.projects.filter((project) => project.owner === organization)),
          })),
        }),
      },
      node: ({ id }: { id: string }) => {
        const project = visible(login).find((candidate) => candidate.id === id);
        return project ? projectNode(project) : null;
      },
    };
  }

  return fake;
}

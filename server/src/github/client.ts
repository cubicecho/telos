import { graphql as octokitGraphql } from '@octokit/graphql';
import type {
  PickableProjectsQuery,
  PickableProjectsQueryVariables,
  ProjectBoardQuery,
  ProjectBoardQueryVariables,
  ProjectItemsQuery,
  ProjectItemsQueryVariables,
} from '../../__generated__/github.ts';
import { githubApiUrl } from '../core/config.ts';
import { errorMessage } from '../core/errors.ts';

// GitHub's GraphQL API, as the sync reads it: the projects a token can pick from, a project's
// single-select fields, and its items. Each operation is a `/* GraphQL */` string that codegen checks
// against GitHub's schema (src/github/schema.docs.graphql) and writes the result and variable types of
// (__generated__/github.ts, named after the operation); a call names those types. Each asks only for
// the fields it names. What leaves this module is plain data, so nothing else depends on GitHub's types.

/** A GitHub project someone can choose to follow. */
export interface ProjectSummary {
  /** Its node id. */
  id: string;
  title: string;
  number: number;
  url: string;
  /** The user or organization that owns it. */
  owner: string;
  closed: boolean;
}

/** A single-select field, whose options can be a project's lanes. */
export interface SelectField {
  id: string;
  name: string;
  /** In the order GitHub shows them. */
  options: Array<{ id: string; name: string }>;
}

/** A project, with the single-select fields that could be its lanes. */
export interface Board {
  id: string;
  title: string;
  url: string;
  closed: boolean;
  fields: SelectField[];
}

/** What an item is on GitHub. */
export type ContentKind = 'draft' | 'issue' | 'pullRequest';

/** An item on a project's board. */
export interface Item {
  /** The item's node id: the same issue on two projects is two items. */
  id: string;
  archived: boolean;
  /** The option it has on the lanes' field, or null for none ("No status"). */
  optionId: string | null;
  kind: ContentKind;
  /** The issue's, pull request's or draft issue's node id. */
  contentId: string;
  title: string;
  body: string;
  /** Where to open it on GitHub. Null for a draft issue, which has no page of its own. */
  url: string | null;
}

/** How the sync reaches GitHub: one token's view of it. */
export interface GithubClient {
  /** Sends an operation; `Result` and `Variables` are the types codegen wrote for it. */
  ask<Result, Variables extends Record<string, unknown>>(operation: string, variables: Variables): Promise<Result>;
}

/**
 * A client that asks GitHub with a token.
 *
 * @param token A classic token with the project scope (github/connection.ts).
 * @returns The client.
 */
export function githubClient(token: string): GithubClient {
  const send = octokitGraphql.defaults({ baseUrl: githubApiUrl(), headers: { authorization: `token ${token}` } });
  return {
    ask: (operation, variables) => send(operation, variables),
  };
}

/**
 * What went wrong asking GitHub, in a sentence a person can act on.
 *
 * @param error What the client threw.
 * @returns The sentence.
 */
export function describeGithubError(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    if (error.status === 401) return 'GitHub no longer accepts the token. Connect GitHub again in Settings.';
    if (error.status === 403) return 'GitHub refused, perhaps for its rate limit. The next sync tries again.';
  }
  return `GitHub could not be read: ${errorMessage(error)}`;
}

/** How many of a connection GitHub hands back at once, its most. */
const PAGE = 100;

const PickableProjects = /* GraphQL */ `
  query PickableProjects($first: Int!) {
    viewer {
      login
      projectsV2(first: $first) {
        nodes {
          id
          title
          number
          url
          closed
        }
      }
      organizations(first: $first) {
        nodes {
          login
          projectsV2(first: $first) {
            nodes {
              id
              title
              number
              url
              closed
            }
          }
        }
      }
    }
  }
`;

/**
 * The projects a token can pick from: its owner's, then each of their organizations'. The first page of
 * each, open ones first: enough to choose from, as GitHub lists them.
 *
 * @param client The client.
 * @returns The projects.
 */
export async function listProjects(client: GithubClient): Promise<ProjectSummary[]> {
  const { viewer } = await client.ask<PickableProjectsQuery, PickableProjectsQueryVariables>(PickableProjects, {
    first: PAGE,
  });
  const owned = [{ login: viewer.login, projects: viewer.projectsV2.nodes }];
  for (const organization of viewer.organizations.nodes ?? []) {
    if (organization) owned.push({ login: organization.login, projects: organization.projectsV2.nodes });
  }
  const projects = owned.flatMap(({ login, projects }) =>
    (projects ?? []).flatMap((project) => (project ? [{ ...project, owner: login }] : [])),
  );
  return projects.sort((a, b) => Number(a.closed) - Number(b.closed));
}

const ProjectBoard = /* GraphQL */ `
  query ProjectBoard($id: ID!) {
    node(id: $id) {
      ... on ProjectV2 {
        id
        title
        url
        closed
        fields(first: 50) {
          nodes {
            ... on ProjectV2SingleSelectField {
              id
              name
              options {
                id
                name
              }
            }
          }
        }
      }
    }
  }
`;

/**
 * A project and its single-select fields.
 *
 * @param client The client.
 * @param projectId The project's node id.
 * @returns The board, or null when the token cannot see a project by that id.
 */
export async function readBoard(client: GithubClient, projectId: string): Promise<Board | null> {
  const { node } = await client.ask<ProjectBoardQuery, ProjectBoardQueryVariables>(ProjectBoard, { id: projectId });
  if (!node || !('fields' in node)) return null;
  const fields = (node.fields.nodes ?? []).flatMap((field) =>
    field && 'options' in field ? [{ id: field.id, name: field.name, options: field.options }] : [],
  );
  return { id: node.id, title: node.title, url: node.url, closed: node.closed, fields };
}

const ProjectItems = /* GraphQL */ `
  query ProjectItems($id: ID!, $field: String!, $first: Int!, $after: String) {
    node(id: $id) {
      ... on ProjectV2 {
        items(first: $first, after: $after, archivedStates: [ARCHIVED, NOT_ARCHIVED]) {
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes {
            id
            isArchived
            fieldValueByName(name: $field) {
              ... on ProjectV2ItemFieldSingleSelectValue {
                optionId
              }
            }
            content {
              __typename
              ... on DraftIssue {
                id
                title
                body
              }
              ... on Issue {
                id
                title
                body
                url
              }
              ... on PullRequest {
                id
                title
                body
                url
              }
            }
          }
        }
      }
    }
  }
`;

/** An item's content kind, by its GraphQL type. */
const KINDS: Record<string, ContentKind> = { DraftIssue: 'draft', Issue: 'issue', PullRequest: 'pullRequest' };

/**
 * Every item on a project, archived ones too, with the option each has on one field. An item whose content
 * the token cannot see (an issue in a private repository, without the repo scope) is left out.
 *
 * @param client The client.
 * @param projectId The project's node id.
 * @param fieldName The lanes' field, by its name as GitHub has it now.
 * @returns The items, in the project's order.
 */
export async function readItems(client: GithubClient, projectId: string, fieldName: string): Promise<Item[]> {
  const items: Item[] = [];
  let after: string | null = null;
  do {
    const page = await readItemsPage(client, projectId, fieldName, after);
    items.push(...page.items);
    after = page.next;
  } while (after);
  return items;
}

/**
 * One page of a project's items.
 *
 * @param client The client.
 * @param projectId The project's node id.
 * @param fieldName The lanes' field, by name.
 * @param after The cursor the last page ended at, or null for the first.
 * @returns The page's items, and the cursor to read the next from, or null at the end.
 */
async function readItemsPage(
  client: GithubClient,
  projectId: string,
  fieldName: string,
  after: string | null,
): Promise<{ items: Item[]; next: string | null }> {
  const { node } = await client.ask<ProjectItemsQuery, ProjectItemsQueryVariables>(ProjectItems, {
    id: projectId,
    field: fieldName,
    first: PAGE,
    after,
  });
  if (!node || !('items' in node)) return { items: [], next: null };
  const items = (node.items.nodes ?? []).flatMap((item): Item[] => {
    const content = item?.content;
    if (!item || !content || !('id' in content)) return [];
    const value = item.fieldValueByName;
    return [
      {
        id: item.id,
        archived: item.isArchived,
        optionId: value && 'optionId' in value ? (value.optionId ?? null) : null,
        kind: KINDS[content.__typename],
        contentId: content.id,
        title: content.title,
        body: content.body,
        url: 'url' in content ? content.url : null,
      },
    ];
  });
  const { hasNextPage, endCursor } = node.items.pageInfo;
  return { items, next: hasNextPage ? endCursor : null };
}

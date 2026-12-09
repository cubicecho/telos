import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { describeGithubError, githubClient, listProjects, readBoard, readItems } from '../../github/client.ts';
import { type FakeGithub, type FakeProject, startFakeGithub } from './fake-github.ts';

// The sync's view of GitHub: the operations are typed from GitHub's schema by codegen; these run them
// against the fake, which serves a slice of it.

let github: FakeGithub;

beforeAll(async () => {
  github = await startFakeGithub();
  process.env.GITHUB_API_URL = github.url;
});

afterAll(async () => {
  delete process.env.GITHUB_API_URL;
  await github.close();
});

/** A project with a Status field of three options, owned by `owner`. */
function project(id: string, owner: string, overrides: Partial<FakeProject> = {}): FakeProject {
  return {
    id,
    number: 1,
    title: `Board ${id}`,
    owner,
    closed: false,
    fields: [
      {
        id: 'F_status',
        name: 'Status',
        options: [
          { id: 'todo', name: 'Todo' },
          { id: 'doing', name: 'In progress' },
          { id: 'done', name: 'Done' },
        ],
      },
    ],
    items: [],
    ...overrides,
  };
}

beforeEach(() => {
  github.tokens.clear();
  github.tokens.set('ghp_good', { login: 'octo', scopes: ['project'] });
  github.projects = [];
  github.organizations = new Map([['octo', ['acme']]]);
  github.pageSize = 100;
});

const client = () => githubClient('ghp_good');

describe('the GitHub client', () => {
  it('lists the projects a token can pick from, its own and its organizations’, open ones first', async () => {
    github.projects = [
      project('P_old', 'octo', { closed: true }),
      project('P_mine', 'octo'),
      project('P_org', 'acme'),
      project('P_stranger', 'someone-else'),
    ];
    const projects = await listProjects(client());
    expect(projects.map((p) => [p.id, p.owner, p.closed])).toEqual([
      ['P_mine', 'octo', false],
      ['P_org', 'acme', false],
      ['P_old', 'octo', true],
    ]);
    expect(projects[0]).toMatchObject({
      title: 'Board P_mine',
      number: 1,
      url: expect.stringContaining('/projects/1'),
    });
  });

  it('reads a board’s single-select fields and their options, in order', async () => {
    github.projects = [project('P_mine', 'octo')];
    const board = await readBoard(client(), 'P_mine');
    expect(board).toMatchObject({ id: 'P_mine', title: 'Board P_mine', closed: false });
    expect(board?.fields).toEqual([
      {
        id: 'F_status',
        name: 'Status',
        options: [
          { id: 'todo', name: 'Todo' },
          { id: 'doing', name: 'In progress' },
          { id: 'done', name: 'Done' },
        ],
      },
    ]);
  });

  it('says there is no board for a project the token cannot see', async () => {
    github.projects = [project('P_stranger', 'someone-else')];
    expect(await readBoard(client(), 'P_stranger')).toBeNull();
  });

  it('reads every item across pages, archived ones too, with its option on the field', async () => {
    github.pageSize = 2;
    github.projects = [
      project('P_mine', 'octo', {
        items: [
          {
            id: 'I_1',
            archived: false,
            values: { Status: 'doing' },
            content: { __typename: 'Issue', id: 'ISSUE_1', title: 'Fix it', body: 'Why', url: 'https://x/1' },
          },
          {
            id: 'I_2',
            archived: false,
            values: {},
            content: { __typename: 'DraftIssue', id: 'DRAFT_2', title: 'Idea', body: '' },
          },
          {
            id: 'I_3',
            archived: true,
            values: { Status: 'done' },
            content: { __typename: 'PullRequest', id: 'PR_3', title: 'Ship it', body: 'Done', url: 'https://x/3' },
          },
        ],
      }),
    ];
    const items = await readItems(client(), 'P_mine', 'Status');
    expect(items).toEqual([
      {
        id: 'I_1',
        archived: false,
        optionId: 'doing',
        kind: 'issue',
        contentId: 'ISSUE_1',
        title: 'Fix it',
        body: 'Why',
        url: 'https://x/1',
      },
      {
        id: 'I_2',
        archived: false,
        optionId: null,
        kind: 'draft',
        contentId: 'DRAFT_2',
        title: 'Idea',
        body: '',
        url: null,
      },
      {
        id: 'I_3',
        archived: true,
        optionId: 'done',
        kind: 'pullRequest',
        contentId: 'PR_3',
        title: 'Ship it',
        body: 'Done',
        url: 'https://x/3',
      },
    ]);
  });

  it('says what to do when GitHub no longer accepts the token', async () => {
    const error = await readBoard(githubClient('ghp_revoked'), 'P_mine').catch((caught: unknown) => caught);
    expect(describeGithubError(error)).toMatch(/Connect GitHub again in Settings/);
  });
});

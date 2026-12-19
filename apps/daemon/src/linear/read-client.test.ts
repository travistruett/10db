import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createLinearReadClient, LinearReadError } from './read-client';

interface GraphqlReply {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body: unknown;
}

const RequestBody = z.object({
  query: z.string(),
  variables: z.record(z.string(), z.unknown()),
});

function fakeLinear(replies: readonly GraphqlReply[]): {
  readonly send: typeof fetch;
  readonly requests: { readonly query: string; readonly variables: Record<string, unknown> }[];
} {
  const requests: { query: string; variables: Record<string, unknown> }[] = [];
  let next = 0;
  const send: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    expect(url).toBe('https://api.linear.app/graphql');
    expect(init?.redirect).toBe('error');
    expect(new Headers(init?.headers).get('Authorization')).toBe('lin_api_test');
    if (typeof init?.body !== 'string') throw new Error('invalid test request');
    const parsed = RequestBody.parse(JSON.parse(init.body));
    requests.push({ query: parsed.query, variables: parsed.variables });
    const reply = replies[next++];
    if (reply === undefined) throw new Error('unexpected request');
    return Promise.resolve(
      new Response(JSON.stringify(reply.body), {
        status: reply.status ?? 200,
        headers: { 'content-type': 'application/json', ...reply.headers },
      }),
    );
  };
  return { send, requests };
}

describe('Linear read client', () => {
  it('fails a GraphQL error envelope without exposing Linear text', async () => {
    const { send } = fakeLinear([
      { body: { errors: [{ message: 'secret issue text' }], data: { viewer: null } } },
    ]);

    const read = createLinearReadClient(send, 'lin_api_test');

    await expect(read.identity()).rejects.toMatchObject({
      name: 'LinearReadError',
      code: 'response',
      message: 'Linear could not complete the read.',
    });
  });

  it('reads every workflow page, skips archived states and preserves custom state fields', async () => {
    const { send, requests } = fakeLinear([
      {
        body: {
          data: {
            teams: {
              nodes: [
                {
                  id: 'team-1',
                  name: 'Product',
                  states: {
                    nodes: [
                      {
                        id: 'state-2',
                        name: 'Needs counsel',
                        type: 'triage',
                        position: 2,
                        archivedAt: null,
                      },
                      {
                        id: 'state-old',
                        name: 'Old',
                        type: 'started',
                        position: 1,
                        archivedAt: '2020-01-01',
                      },
                    ],
                    pageInfo: { hasNextPage: true, endCursor: 'states-1' },
                  },
                },
              ],
              pageInfo: { hasNextPage: true, endCursor: 'teams-1' },
            },
          },
        },
      },
      {
        body: {
          data: {
            team: {
              id: 'team-1',
              states: {
                nodes: [
                  {
                    id: 'state-1',
                    name: 'Unstarted',
                    type: 'unstarted',
                    position: 1,
                    archivedAt: null,
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          },
        },
      },
      {
        body: {
          data: {
            teams: {
              nodes: [
                {
                  id: 'team-2',
                  name: 'Operations',
                  states: {
                    nodes: [],
                    pageInfo: { hasNextPage: false, endCursor: null },
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
      },
    ]);

    const result = await createLinearReadClient(send, 'lin_api_test').teams();

    expect(result).toEqual([
      {
        id: 'team-1',
        name: 'Product',
        states: [
          { id: 'state-1', name: 'Unstarted', type: 'unstarted', position: 1 },
          { id: 'state-2', name: 'Needs counsel', type: 'triage', position: 2 },
        ],
      },
      { id: 'team-2', name: 'Operations', states: [] },
    ]);
    expect(requests.map(({ variables }) => variables)).toEqual([
      { after: null },
      { team: 'team-1', after: 'states-1' },
      { after: 'teams-1' },
    ]);
  });

  it('rejects an issue returned outside the requested UUID batch', async () => {
    const { send } = fakeLinear([
      {
        body: {
          data: {
            issues: {
              nodes: [
                {
                  id: 'other',
                  identifier: 'AMP-9',
                  team: { id: 'team-1' },
                  state: { id: 'state-1', name: 'Open', type: 'unstarted', position: 0 },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
      },
    ]);

    await expect(
      createLinearReadClient(send, 'lin_api_test').issues(['wanted']),
    ).rejects.toBeInstanceOf(LinearReadError);
  });

  it('reads one consistent snapshot with a nullable bot author and oldest comments first', async () => {
    const { send, requests } = fakeLinear([
      {
        body: {
          data: {
            issue: {
              id: 'issue-1',
              identifier: 'AMP-1',
              title: 'Keep identity exact',
              description: 'Issue description',
              team: { id: 'team-1', organization: { id: 'workspace-1' } },
              state: { id: 'state-1', name: 'Open', type: 'unstarted', position: 0 },
              labels: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
              comments: {
                nodes: [
                  {
                    id: 'comment-later',
                    body: 'Later comment',
                    createdAt: '2026-12-16T12:00:00.000Z',
                    user: null,
                    botActor: { name: null },
                  },
                  {
                    id: 'comment-earlier',
                    body: 'Earlier comment',
                    createdAt: '2026-12-16T10:00:00.000Z',
                    user: { displayName: 'Builder' },
                    botActor: null,
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
              inverseRelations: {
                nodes: [
                  {
                    id: 'relation-1',
                    type: 'blocks',
                    issue: {
                      id: 'issue-2',
                      identifier: 'AMP-2',
                      title: 'Dependency',
                      description: 'Dependency description',
                      state: { name: 'Started', type: 'started' },
                    },
                  },
                ],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
              relations: {
                nodes: [],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          },
        },
      },
    ]);

    const snapshot = await createLinearReadClient(send, 'lin_api_test').snapshot(
      'issue-1',
      'workspace-1',
    );

    expect(snapshot.kind).toBe('read');
    if (snapshot.kind !== 'read') throw new Error('expected snapshot text');
    expect(snapshot.text.indexOf('Earlier comment')).toBeLessThan(
      snapshot.text.indexOf('Later comment'),
    );
    expect(snapshot.text).toContain('### Unknown · 2026-12-16T12:00:00.000Z');
    expect(snapshot.text).toContain('Dependency description');
    expect(snapshot.text).toContain('Relation visibility is limited by this Linear key');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.query).toContain('comments(first: 50)');
    expect(requests[0]?.query).toContain('inverseRelations(first: 5)');
    expect(requests[0]?.query).toContain('relations(first: 5)');
  });

  it('distinguishes an unavailable issue from a snapshot in another workspace', async () => {
    const { send } = fakeLinear([
      { body: { data: { issue: null } } },
      {
        body: {
          data: {
            issue: {
              id: 'issue-1',
              identifier: 'AMP-1',
              title: 'Keep identity exact',
              description: null,
              team: { id: 'team-1', organization: { id: 'workspace-other' } },
              state: { id: 'state-1', name: 'Open', type: 'unstarted', position: 0 },
              labels: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
              comments: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
              inverseRelations: {
                nodes: [],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
              relations: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
            },
          },
        },
      },
    ]);

    const client = createLinearReadClient(send, 'lin_api_test');
    await expect(client.snapshot('issue-1', 'workspace-expected')).rejects.toMatchObject({
      code: 'incomplete',
      message: 'The linked Linear issue is unavailable to this key.',
    });
    await expect(client.snapshot('issue-1', 'workspace-expected')).rejects.toMatchObject({
      code: 'identity',
    });
  });
});

describe('the open issue list', () => {
  it('returns the rows read so far, cut short, when Linear limits the rate part way', async () => {
    const empty = { hasNextPage: false, endCursor: null };
    const node = {
      id: 'u-1',
      identifier: 'SMP-1',
      title: 'Made-up issue',
      description: null,
      url: 'https://linear.app/sample/issue/SMP-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      archivedAt: null,
      state: { name: 'Todo', type: 'unstarted' },
      assignee: null,
      project: null,
      projectMilestone: null,
      parent: null,
      labels: { nodes: [], pageInfo: empty },
      children: { nodes: [], pageInfo: empty },
      inverseRelations: { nodes: [], pageInfo: empty },
    };
    const { send } = fakeLinear([
      {
        body: {
          data: { issues: { nodes: [node], pageInfo: { hasNextPage: true, endCursor: 'c1' } } },
        },
      },
      { status: 429, headers: { 'retry-after': '30' }, body: {} },
    ]);
    const list = await createLinearReadClient(send, 'lin_api_test').openIssues(2000);
    expect(list.truncated).toBe(true);
    expect(list.cutBy).toBe('rate');
    expect(list.issues.map((issue) => issue.key)).toEqual(['SMP-1']);
  });

  it('reads the relations past the first five of an issue, so none of its blockers is lost', async () => {
    const empty = { hasNextPage: false, endCursor: null };
    const relation = (key: string) => ({
      type: 'blocks',
      issue: { identifier: key, state: { type: 'started' } },
    });
    const node = {
      id: 'u-1',
      identifier: 'SMP-1',
      title: 'Made-up issue',
      description: null,
      url: 'https://linear.app/sample/issue/SMP-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      archivedAt: null,
      state: { name: 'Todo', type: 'unstarted' },
      assignee: null,
      project: null,
      projectMilestone: null,
      parent: null,
      labels: { nodes: [], pageInfo: empty },
      children: { nodes: [], pageInfo: empty },
      inverseRelations: {
        nodes: ['SMP-2', 'SMP-3'].map(relation),
        pageInfo: { hasNextPage: true, endCursor: 'r1' },
      },
    };
    const { send, requests } = fakeLinear([
      { body: { data: { issues: { nodes: [node], pageInfo: empty } } } },
      {
        body: {
          data: {
            issue: {
              id: 'u-1',
              inverseRelations: { nodes: ['SMP-4'].map(relation), pageInfo: empty },
            },
          },
        },
      },
    ]);
    const list = await createLinearReadClient(send, 'lin_api_test').openIssues(2000);
    expect(list.issues[0]?.blockedBy).toEqual(['SMP-2', 'SMP-3', 'SMP-4']);
    expect(requests[1]?.variables).toEqual({ id: 'u-1', after: 'r1' });
  });
});

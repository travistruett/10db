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

  it('rejects a snapshot from another workspace', async () => {
    const { send } = fakeLinear([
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
            },
          },
        },
      },
    ]);

    await expect(
      createLinearReadClient(send, 'lin_api_test').snapshot('issue-1', 'workspace-expected'),
    ).rejects.toMatchObject({ code: 'identity' });
  });
});

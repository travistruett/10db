import { z } from 'zod';
import { SNAPSHOT_RELATIONS, type LinearSnapshot } from './snapshot';

const LINEAR_GRAPHQL_URL = 'https://api.linear.app/graphql';
const ACTION_TIMEOUT_MS = 15_000;
const MAX_REQUESTS = 100;
const ISSUE_BATCH_SIZE = 20;
const SNAPSHOT_COMMENT_LIMIT = 50;

export interface LinearReadIdentity {
  workspaceId: string;
  workspaceName: string;
  viewerId: string;
  viewerName: string;
}

export interface LinearReadState {
  id: string;
  name: string;
  type: string;
  position: number;
}
export interface LinearReadTeam {
  id: string;
  name: string;
  states: LinearReadState[];
}
export interface LinearReadIssue {
  id: string;
  identifier: string;
  teamId: string;
  state: LinearReadState;
}

export interface LinearReadClient {
  identity(): Promise<LinearReadIdentity>;
  teams(): Promise<LinearReadTeam[]>;
  issues(ids: readonly string[]): Promise<LinearReadIssue[]>;
  snapshot(issueId: string, workspaceId: string): Promise<LinearSnapshot>;
}

export type LinearReadErrorCode =
  | 'identity'
  | 'incomplete'
  | 'network'
  | 'quota'
  | 'response'
  | 'timeout'
  | 'unauthorized';

/** A safe failure at the Linear network boundary. It never carries response or credential text. */
export class LinearReadError extends Error {
  readonly code: LinearReadErrorCode;

  constructor(code: LinearReadErrorCode, message: string) {
    super(message);
    this.name = 'LinearReadError';
    this.code = code;
  }
}

const PageInfo = z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() });
const State = z.object({
  id: z.string().min(1),
  name: z.string(),
  type: z.string(),
  position: z.number(),
});
const StateWithArchive = State.extend({ archivedAt: z.string().nullable() });

const IdentityData = z.object({
  viewer: z.object({ id: z.string().min(1), name: z.string() }),
  organization: z.object({ id: z.string().min(1), name: z.string() }),
});

const TeamStates = z.object({ nodes: z.array(StateWithArchive), pageInfo: PageInfo });
const TeamsData = z.object({
  teams: z.object({
    nodes: z.array(z.object({ id: z.string().min(1), name: z.string(), states: TeamStates })),
    pageInfo: PageInfo,
  }),
});
const TeamStatesData = z.object({
  team: z.object({ id: z.string().min(1), states: TeamStates }).nullable(),
});

const IssuesData = z.object({
  issues: z.object({
    nodes: z.array(
      z.object({
        id: z.string().min(1),
        identifier: z.string().min(1),
        team: z.object({ id: z.string().min(1) }),
        state: State,
      }),
    ),
    pageInfo: PageInfo,
  }),
});

const SnapshotIssueData = z.object({
  issue: z
    .object({
      id: z.string().min(1),
      identifier: z.string().min(1),
      title: z.string(),
      description: z.string().nullable(),
      team: z.object({
        id: z.string().min(1),
        organization: z.object({ id: z.string().min(1) }),
      }),
      state: State,
      labels: z.object({
        nodes: z.array(z.object({ id: z.string().min(1), name: z.string() })),
        pageInfo: PageInfo,
      }),
    })
    .nullable(),
});

const CommentsData = z.object({
  issue: z
    .object({
      id: z.string().min(1),
      comments: z.object({
        nodes: z.array(
          z.object({
            id: z.string().min(1),
            body: z.string(),
            createdAt: z.string(),
            user: z.object({ displayName: z.string() }).nullable(),
            botActor: z.object({ name: z.string() }).nullable(),
          }),
        ),
        pageInfo: PageInfo,
      }),
    })
    .nullable(),
});

const RelatedIssue = z.object({
  id: z.string().min(1),
  identifier: z.string().min(1),
  title: z.string(),
  state: z.object({ name: z.string(), type: z.string() }),
});
const IncomingRelationsData = z.object({
  issue: z
    .object({
      id: z.string().min(1),
      inverseRelations: z.object({
        nodes: z.array(z.object({ id: z.string().min(1), type: z.string(), issue: RelatedIssue })),
        pageInfo: PageInfo,
      }),
    })
    .nullable(),
});
const OutgoingRelationsData = z.object({
  issue: z
    .object({
      id: z.string().min(1),
      relations: z.object({
        nodes: z.array(
          z.object({ id: z.string().min(1), type: z.string(), relatedIssue: RelatedIssue }),
        ),
        pageInfo: PageInfo,
      }),
    })
    .nullable(),
});

const Envelope = z.object({
  data: z.unknown().optional(),
  errors: z
    .array(z.object({ extensions: z.object({ code: z.string().optional() }).optional() }))
    .optional(),
});

const IDENTITY_QUERY = /* GraphQL */ `
  query LinearReadIdentity {
    viewer {
      id
      name
    }
    organization {
      id
      name
    }
  }
`;

const TEAMS_QUERY = /* GraphQL */ `
  query LinearReadTeams($after: String) {
    teams(first: 50, after: $after) {
      nodes {
        id
        name
        states(first: 50) {
          nodes {
            id
            name
            type
            position
            archivedAt
          }
          pageInfo {
            hasNextPage
            endCursor
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

const TEAM_STATES_QUERY = /* GraphQL */ `
  query LinearReadTeamStates($team: String!, $after: String) {
    team(id: $team) {
      id
      states(first: 50, after: $after) {
        nodes {
          id
          name
          type
          position
          archivedAt
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

const ISSUES_QUERY = /* GraphQL */ `
  query LinearReadIssues($ids: [ID!]!, $after: String) {
    issues(first: 20, after: $after, includeArchived: true, filter: { id: { in: $ids } }) {
      nodes {
        id
        identifier
        team {
          id
        }
        state {
          id
          name
          type
          position
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

const SNAPSHOT_ISSUE_QUERY = /* GraphQL */ `
  query LinearReadSnapshot($issue: String!) {
    issue(id: $issue) {
      id
      identifier
      title
      description
      team {
        id
        organization {
          id
        }
      }
      state {
        id
        name
        type
        position
      }
      labels(first: 50) {
        nodes {
          id
          name
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

const SNAPSHOT_COMMENTS_QUERY = /* GraphQL */ `
  query LinearReadSnapshotComments($issue: String!) {
    issue(id: $issue) {
      id
      comments(first: 50) {
        nodes {
          id
          body
          createdAt
          user {
            displayName
          }
          botActor {
            name
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

const SNAPSHOT_INCOMING_QUERY = /* GraphQL */ `
  query LinearReadSnapshotIncoming($issue: String!) {
    issue(id: $issue) {
      id
      inverseRelations(first: 5) {
        nodes {
          id
          type
          issue {
            id
            identifier
            title
            state {
              name
              type
            }
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

const SNAPSHOT_OUTGOING_QUERY = /* GraphQL */ `
  query LinearReadSnapshotOutgoing($issue: String!) {
    issue(id: $issue) {
      id
      relations(first: 5) {
        nodes {
          id
          type
          relatedIssue {
            id
            identifier
            title
            state {
              name
              type
            }
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

interface RequestBudget {
  count: number;
  readonly signal: AbortSignal;
}

function retryAfter(headers: Headers): string | null {
  const value = headers.get('retry-after');
  if (value === null) return null;
  if (/^\d{1,9}$/u.test(value)) return `${value} seconds`;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : value;
}

function quotaError(headers: Headers): LinearReadError {
  const retry = retryAfter(headers);
  return new LinearReadError(
    'quota',
    retry === null
      ? 'Linear rate limit reached.'
      : `Linear rate limit reached. Retry after ${retry}.`,
  );
}

function cursorOf(page: z.infer<typeof PageInfo>): string | null {
  if (!page.hasNextPage) return null;
  if (page.endCursor === null)
    throw new LinearReadError('incomplete', 'Linear returned an incomplete page.');
  return page.endCursor;
}

function stateOf(state: z.infer<typeof State>): LinearReadState {
  return { id: state.id, name: state.name, type: state.type, position: state.position };
}

function uniqueById(values: readonly { readonly id: string }[]): void {
  const ids = new Set<string>();
  for (const value of values) {
    if (ids.has(value.id))
      throw new LinearReadError('incomplete', 'Linear returned duplicate records.');
    ids.add(value.id);
  }
}

function action<T>(run: (budget: RequestBudget) => Promise<T>): Promise<T> {
  const signal = AbortSignal.timeout(ACTION_TIMEOUT_MS);
  return run({ count: 0, signal }).catch((error: unknown) => {
    if (error instanceof LinearReadError) throw error;
    if (signal.aborted) throw new LinearReadError('timeout', 'Linear did not answer in time.');
    throw new LinearReadError('network', 'Linear could not be reached.');
  });
}

function snapshotText(input: {
  readonly issue: z.infer<typeof SnapshotIssueData>['issue'] & {};
  readonly comments: z.infer<typeof CommentsData>['issue'] & {};
  readonly incoming: z.infer<typeof IncomingRelationsData>['issue'] & {};
  readonly outgoing: z.infer<typeof OutgoingRelationsData>['issue'] & {};
}): string {
  const labels = input.issue.labels.nodes.map(({ name }) => name);
  const lines = [
    'LINEAR ISSUE SNAPSHOT',
    '',
    `# ${input.issue.identifier}: ${input.issue.title}`,
    `Status: ${input.issue.state.name} (${input.issue.state.type})`,
    `Labels: ${labels.length === 0 ? 'none' : labels.join(', ')}`,
  ];
  if (input.issue.labels.pageInfo.hasNextPage) lines.push('[truncated: more labels]');
  lines.push('', '## Description', input.issue.description ?? '(none)', '', '## Comments');
  if (input.comments.comments.nodes.length === 0) lines.push('(none)');
  for (const comment of input.comments.comments.nodes) {
    const author = comment.user?.displayName ?? comment.botActor?.name ?? 'Unknown';
    lines.push('', `### ${author} · ${comment.createdAt}`, comment.body);
  }
  if (input.comments.comments.pageInfo.hasNextPage)
    lines.push('', `[truncated: more than ${String(SNAPSHOT_COMMENT_LIMIT)} comments]`);

  const related: { heading: string; issue: z.infer<typeof RelatedIssue> }[] = [];
  for (const relation of input.incoming.inverseRelations.nodes)
    related.push({
      heading: relation.type === 'blocks' ? 'Blocked by' : 'Related',
      issue: relation.issue,
    });
  for (const relation of input.outgoing.relations.nodes)
    related.push({
      heading: relation.type === 'blocks' ? 'Blocking' : 'Related',
      issue: relation.relatedIssue,
    });
  lines.push('', '## Relations');
  if (related.length === 0) lines.push('(none)');
  for (const relation of related.slice(0, SNAPSHOT_RELATIONS))
    lines.push(
      `- ${relation.heading}: ${relation.issue.identifier} — ${relation.issue.title} — ${relation.issue.state.name} (${relation.issue.state.type})`,
    );
  if (
    related.length > SNAPSHOT_RELATIONS ||
    input.incoming.inverseRelations.pageInfo.hasNextPage ||
    input.outgoing.relations.pageInfo.hasNextPage
  )
    lines.push(`[truncated: more than ${String(SNAPSHOT_RELATIONS)} relations]`);
  return lines.join('\n');
}

export function createLinearReadClient(send: typeof fetch, apiKey: string): LinearReadClient {
  const request = async <T>(
    budget: RequestBudget,
    query: string,
    variables: Readonly<Record<string, unknown>>,
    schema: z.ZodType<T>,
  ): Promise<T> => {
    budget.count += 1;
    if (budget.count > MAX_REQUESTS)
      throw new LinearReadError('incomplete', 'Linear read exceeded its request limit.');

    let response: Response;
    try {
      response = await send(LINEAR_GRAPHQL_URL, {
        method: 'POST',
        redirect: 'error',
        signal: budget.signal,
        headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }),
      });
    } catch {
      if (budget.signal.aborted)
        throw new LinearReadError('timeout', 'Linear did not answer in time.');
      throw new LinearReadError('network', 'Linear could not be reached.');
    }

    if (response.status === 401 || response.status === 403)
      throw new LinearReadError('unauthorized', 'Linear rejected the connection.');
    if (response.status === 429) throw quotaError(response.headers);
    if (!response.ok) throw new LinearReadError('response', 'Linear could not complete the read.');

    let raw: unknown;
    try {
      raw = JSON.parse(await response.text());
    } catch {
      throw new LinearReadError('response', 'Linear returned an invalid response.');
    }
    const envelope = Envelope.safeParse(raw);
    if (!envelope.success)
      throw new LinearReadError('response', 'Linear returned an invalid response.');
    if (envelope.data.errors?.some(({ extensions }) => extensions?.code === 'RATELIMITED'))
      throw quotaError(response.headers);
    if (envelope.data.errors !== undefined && envelope.data.errors.length > 0)
      throw new LinearReadError('response', 'Linear could not complete the read.');
    const parsed = schema.safeParse(envelope.data.data);
    if (!parsed.success)
      throw new LinearReadError('incomplete', 'Linear returned incomplete data.');
    return parsed.data;
  };

  return {
    identity: () =>
      action(async (budget) => {
        const data = await request(budget, IDENTITY_QUERY, {}, IdentityData);
        return {
          workspaceId: data.organization.id,
          workspaceName: data.organization.name,
          viewerId: data.viewer.id,
          viewerName: data.viewer.name,
        };
      }),

    teams: () =>
      action(async (budget) => {
        const teams: LinearReadTeam[] = [];
        let after: string | null = null;
        do {
          const page = await request(budget, TEAMS_QUERY, { after }, TeamsData);
          for (const team of page.teams.nodes) {
            const states = [...team.states.nodes];
            let stateAfter = cursorOf(team.states.pageInfo);
            while (stateAfter !== null) {
              const statePage = await request(
                budget,
                TEAM_STATES_QUERY,
                { team: team.id, after: stateAfter },
                TeamStatesData,
              );
              if (statePage.team === null || statePage.team.id !== team.id)
                throw new LinearReadError('identity', 'Linear returned a different team.');
              states.push(...statePage.team.states.nodes);
              stateAfter = cursorOf(statePage.team.states.pageInfo);
            }
            uniqueById(states);
            teams.push({
              id: team.id,
              name: team.name,
              states: states
                .filter(({ archivedAt }) => archivedAt === null)
                .map(stateOf)
                .sort((left, right) => left.position - right.position),
            });
          }
          after = cursorOf(page.teams.pageInfo);
        } while (after !== null);
        uniqueById(teams);
        return teams;
      }),

    issues: (ids) =>
      action(async (budget) => {
        const requested = [...new Set(ids)];
        const issues: LinearReadIssue[] = [];
        for (let offset = 0; offset < requested.length; offset += ISSUE_BATCH_SIZE) {
          const batch = requested.slice(offset, offset + ISSUE_BATCH_SIZE);
          const allowed = new Set(batch);
          let after: string | null = null;
          do {
            const page = await request(budget, ISSUES_QUERY, { ids: batch, after }, IssuesData);
            for (const issue of page.issues.nodes) {
              if (!allowed.has(issue.id))
                throw new LinearReadError('identity', 'Linear returned an unrequested issue.');
              issues.push({
                id: issue.id,
                identifier: issue.identifier,
                teamId: issue.team.id,
                state: stateOf(issue.state),
              });
            }
            after = cursorOf(page.issues.pageInfo);
          } while (after !== null);
        }
        uniqueById(issues);
        const order = new Map(requested.map((id, index) => [id, index]));
        return issues.sort((left, right) => (order.get(left.id) ?? 0) - (order.get(right.id) ?? 0));
      }),

    snapshot: (issueId, workspaceId) =>
      action(async (budget) => {
        const issueData = await request(
          budget,
          SNAPSHOT_ISSUE_QUERY,
          { issue: issueId },
          SnapshotIssueData,
        );
        if (issueData.issue === null || issueData.issue.id !== issueId)
          throw new LinearReadError('identity', 'Linear returned a different issue.');
        if (issueData.issue.team.organization.id !== workspaceId)
          throw new LinearReadError('identity', 'Linear returned a different workspace.');

        const commentsData = await request(
          budget,
          SNAPSHOT_COMMENTS_QUERY,
          { issue: issueId },
          CommentsData,
        );
        if (commentsData.issue === null || commentsData.issue.id !== issueId)
          throw new LinearReadError('identity', 'Linear returned a different issue.');
        const incomingData = await request(
          budget,
          SNAPSHOT_INCOMING_QUERY,
          { issue: issueId },
          IncomingRelationsData,
        );
        if (incomingData.issue === null || incomingData.issue.id !== issueId)
          throw new LinearReadError('identity', 'Linear returned a different issue.');
        const outgoingData = await request(
          budget,
          SNAPSHOT_OUTGOING_QUERY,
          { issue: issueId },
          OutgoingRelationsData,
        );
        if (outgoingData.issue === null || outgoingData.issue.id !== issueId)
          throw new LinearReadError('identity', 'Linear returned a different issue.');
        return {
          kind: 'read',
          text: snapshotText({
            issue: issueData.issue,
            comments: commentsData.issue,
            incoming: incomingData.issue,
            outgoing: outgoingData.issue,
          }),
        };
      }),
  };
}

import {
  LinearReadIdentity,
  LinearReadState,
  LinearReadTeam,
  type LinearReadIssue,
} from '@10db/contracts';
import { z } from 'zod';
import { SNAPSHOT_RELATIONS, type LinearSnapshot } from './snapshot';

const LINEAR_GRAPHQL_URL = 'https://api.linear.app/graphql';
const ACTION_TIMEOUT_MS = 15_000;
const MAX_REQUESTS = 100;
/** Issues asked for at once: a project can link hundreds, and one check has `ACTION_TIMEOUT_MS` for all of them. */
const ISSUE_BATCH_SIZE = 100;
const SNAPSHOT_COMMENT_LIMIT = 50;
/** One list read has this long for every page: past it the issues read so far are the list, marked truncated. */
const LIST_TIMEOUT_MS = 30_000;
/** Issues a page of the list or an import read asks for: its cost is `ISSUE_PAGE_COST`. */
const IMPORT_PAGE_SIZE = 100;
/** Sub-issues counted per issue before the count reads "or more". */
const SUB_ISSUE_COUNT_CAP = 10;
/** Linear's state types of an open issue. */
const OPEN_STATE_TYPES = ['triage', 'backlog', 'unstarted', 'started'];
const OPEN_STATES_LITERAL = JSON.stringify(OPEN_STATE_TYPES);

/** One issue as the import reads it: what the list shows and what an import writes. */
export interface LinearImportIssue {
  readonly id: string;
  readonly key: string;
  readonly title: string;
  readonly description: string | null;
  readonly url: string;
  readonly createdAt: string;
  readonly archived: boolean;
  readonly status: { readonly name: string; readonly type: string };
  readonly labels: readonly string[];
  readonly project: { readonly id: string; readonly name: string } | null;
  readonly milestone: { readonly id: string; readonly name: string } | null;
  readonly parentKey: string | null;
  readonly openSubIssues: number;
  readonly subIssuesMore: boolean;
  readonly assignee: { readonly id: string; readonly name: string } | null;
  /** The open issues that block this one. */
  readonly blockedBy: readonly string[];
}

export interface LinearOpenIssues {
  readonly issues: readonly LinearImportIssue[];
  /** More open issues exist than were returned, or Linear did not answer for all of them in time. */
  readonly truncated: boolean;
  /** What cut it short: the list's own size, Linear's rate limit, or Linear not answering in time. */
  readonly cutBy: 'count' | 'rate' | 'time' | null;
}

export interface LinearReadClient {
  identity(): Promise<LinearReadIdentity>;
  /** The open issues (triage, backlog, unstarted, started), newest first, up to `limit`. */
  openIssues(limit: number): Promise<LinearOpenIssues>;
  /** The issues with these ids, in any state; one Linear no longer returns is missing from the answer. */
  importIssues(ids: readonly string[]): Promise<LinearImportIssue[]>;
  teams(): Promise<LinearReadTeam[]>;
  issues(ids: readonly string[]): Promise<LinearReadIssue[]>;
  snapshot(issueId: string, workspaceId: string): Promise<LinearSnapshot>;
}

export type LinearReadErrorCode =
  | 'identity'
  | 'incomplete'
  | 'network'
  | 'quota'
  | 'requests'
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
// Accept additional Linear properties while validating every public field before saving a key.
const State = z.object(LinearReadState.shape);
const StateWithArchive = State.extend({ archivedAt: z.string().nullable() });

const IdentityData = z.object({
  viewer: z.object({
    id: LinearReadIdentity.shape.viewerId,
    name: LinearReadIdentity.shape.viewerName,
  }),
  organization: z.object({
    id: LinearReadIdentity.shape.workspaceId,
    name: LinearReadIdentity.shape.workspaceName,
  }),
});

const TeamStates = z.object({ nodes: z.array(StateWithArchive), pageInfo: PageInfo });
const TeamsData = z.object({
  teams: z.object({
    nodes: z.array(z.object({ ...LinearReadTeam.shape, states: TeamStates })),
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

const RelatedIssue = z.object({
  id: z.string().min(1),
  identifier: z.string().min(1),
  title: z.string(),
  description: z.string().nullable(),
  state: z.object({ name: z.string(), type: z.string() }),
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
      comments: z.object({
        nodes: z.array(
          z.object({
            id: z.string().min(1),
            body: z.string(),
            createdAt: z.string(),
            user: z.object({ displayName: z.string() }).nullable(),
            botActor: z.object({ name: z.string().nullable() }).nullable(),
          }),
        ),
        pageInfo: PageInfo,
      }),
      inverseRelations: z.object({
        nodes: z.array(z.object({ id: z.string().min(1), type: z.string(), issue: RelatedIssue })),
        pageInfo: PageInfo,
      }),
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
    issues(first: 100, after: $after, includeArchived: true, filter: { id: { in: $ids } }) {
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
      inverseRelations(first: 5) {
        nodes {
          id
          type
          issue {
            id
            identifier
            title
            description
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
      relations(first: 5) {
        nodes {
          id
          type
          relatedIssue {
            id
            identifier
            title
            description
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

/**
 * Linear's complexity of one `IMPORT_ISSUES_QUERY` node, by its documented formula (a scalar 0.1, an object 1,
 * a connection its children times `first`, summed and rounded up): the issue 1 + six scalars 0.6, state,
 * assignee, project and milestone 1.2 each, parent 1.1, labels(10) 10 x 1.1 + 2.2, children(10) 10 x 1.1 + 2.2,
 * inverseRelations(5) 5 x 3.3 + 2.2 (the relation, its issue and that issue's state). That is 52.6 an issue, so
 * a page of 100 is 5,263 against the limit of 10,000 for one query.
 */
const IMPORT_ISSUE_FIELDS = /* GraphQL */ `
  id
  identifier
  title
  description
  url
  createdAt
  archivedAt
  state {
    name
    type
  }
  assignee {
    id
    name
  }
  project {
    id
    name
  }
  projectMilestone {
    id
    name
  }
  parent {
    identifier
  }
  labels(first: 10) {
    nodes {
      name
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
  children(first: ${String(SUB_ISSUE_COUNT_CAP)}, filter: { state: { type: { in: ${OPEN_STATES_LITERAL} } } }) {
    nodes {
      id
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
  inverseRelations(first: 5) {
    nodes {
      type
      issue {
        identifier
        state {
          type
        }
      }
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
`;

const OPEN_ISSUES_QUERY = /* GraphQL */ `
  query LinearImportOpenIssues($after: String) {
    issues(
      first: ${String(IMPORT_PAGE_SIZE)}
      after: $after
      filter: { state: { type: { in: ${OPEN_STATES_LITERAL} } } }
    ) {
      nodes {
        ${IMPORT_ISSUE_FIELDS}
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

const IMPORT_ISSUES_QUERY = /* GraphQL */ `
  query LinearImportIssues($ids: [ID!]!, $after: String) {
    issues(first: ${String(IMPORT_PAGE_SIZE)}, after: $after, includeArchived: true, filter: { id: { in: $ids } }) {
      nodes {
        ${IMPORT_ISSUE_FIELDS}
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

const ImportIssueNode = z.object({
  id: z.string().min(1),
  identifier: z.string().min(1),
  title: z.string(),
  description: z.string().nullable(),
  url: z.string().min(1),
  createdAt: z.string(),
  archivedAt: z.string().nullable(),
  state: z.object({ name: z.string(), type: z.string() }),
  assignee: z.object({ id: z.string().min(1), name: z.string() }).nullable(),
  project: z.object({ id: z.string().min(1), name: z.string() }).nullable(),
  projectMilestone: z.object({ id: z.string().min(1), name: z.string() }).nullable(),
  parent: z.object({ identifier: z.string().min(1) }).nullable(),
  labels: z.object({ nodes: z.array(z.object({ name: z.string() })), pageInfo: PageInfo }),
  children: z.object({ nodes: z.array(z.object({ id: z.string().min(1) })), pageInfo: PageInfo }),
  inverseRelations: z.object({
    nodes: z.array(
      z.object({
        type: z.string(),
        issue: z.object({ identifier: z.string().min(1), state: z.object({ type: z.string() }) }),
      }),
    ),
    pageInfo: PageInfo,
  }),
});
const RELATIONS_PAGE_SIZE = 50;

/** The relations past an issue's first five, read for the few issues that have more. */
const INVERSE_RELATIONS_QUERY = /* GraphQL */ `
  query LinearImportRelations($id: String!, $after: String) {
    issue(id: $id) {
      id
      inverseRelations(first: ${String(RELATIONS_PAGE_SIZE)}, after: $after) {
        nodes {
          type
          issue {
            identifier
            state {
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
const InverseRelationsData = z.object({
  issue: z
    .object({ id: z.string().min(1), inverseRelations: ImportIssueNode.shape.inverseRelations })
    .nullable(),
});
const ImportIssuesData = z.object({
  issues: z.object({ nodes: z.array(ImportIssueNode), pageInfo: PageInfo }),
});

function importIssueOf(node: z.infer<typeof ImportIssueNode>): LinearImportIssue {
  return {
    id: node.id,
    key: node.identifier,
    title: node.title,
    description: node.description,
    url: node.url,
    createdAt: node.createdAt,
    archived: node.archivedAt !== null,
    status: node.state,
    labels: node.labels.nodes.map(({ name }) => name),
    project: node.project,
    milestone: node.projectMilestone,
    parentKey: node.parent?.identifier ?? null,
    openSubIssues: node.children.nodes.length,
    subIssuesMore: node.children.pageInfo.hasNextPage,
    assignee: node.assignee,
    blockedBy: node.inverseRelations.nodes
      .filter(({ type, issue }) => type === 'blocks' && OPEN_STATE_TYPES.includes(issue.state.type))
      .map(({ issue }) => issue.identifier),
  };
}

interface RequestBudget {
  count: number;
  readonly signal: AbortSignal;
}

function retryAfter(headers: Headers): string | null {
  const value = headers.get('retry-after');
  if (value === null) return null;
  if (/^\d{1,9}$/u.test(value)) return `${String(Number(value))} seconds`;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toUTCString();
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

function action<T>(
  run: (budget: RequestBudget) => Promise<T>,
  timeoutMs: number = ACTION_TIMEOUT_MS,
): Promise<T> {
  const signal = AbortSignal.timeout(timeoutMs);
  return run({ count: 0, signal }).catch((error: unknown) => {
    if (error instanceof LinearReadError) throw error;
    if (signal.aborted) throw new LinearReadError('timeout', 'Linear did not answer in time.');
    throw new LinearReadError('network', 'Linear could not be reached.');
  });
}

function snapshotText(issue: NonNullable<z.infer<typeof SnapshotIssueData>['issue']>): string {
  const labels = issue.labels.nodes.map(({ name }) => name);
  const lines = [
    'LINEAR ISSUE SNAPSHOT',
    '',
    `# ${issue.identifier}: ${issue.title}`,
    `Status: ${issue.state.name} (${issue.state.type})`,
    `Labels: ${labels.length === 0 ? 'none' : labels.join(', ')}`,
  ];
  if (issue.labels.pageInfo.hasNextPage) lines.push('[truncated: more labels]');
  lines.push('', '## Description', issue.description ?? '(none)', '', '## Comments');
  if (issue.comments.nodes.length === 0) lines.push('(none)');
  for (const comment of issue.comments.nodes.toSorted((left, right) =>
    left.createdAt.localeCompare(right.createdAt),
  )) {
    const author = comment.user?.displayName ?? comment.botActor?.name ?? 'Unknown';
    lines.push('', `### ${author} · ${comment.createdAt}`, comment.body);
  }
  if (issue.comments.pageInfo.hasNextPage)
    lines.push('', `[truncated: more than ${String(SNAPSHOT_COMMENT_LIMIT)} comments]`);

  const related: { heading: string; issue: z.infer<typeof RelatedIssue> }[] = [];
  for (const relation of issue.inverseRelations.nodes)
    related.push({
      heading: relation.type === 'blocks' ? 'Blocked by' : 'Related',
      issue: relation.issue,
    });
  for (const relation of issue.relations.nodes)
    related.push({
      heading: relation.type === 'blocks' ? 'Blocking' : 'Related',
      issue: relation.relatedIssue,
    });
  lines.push(
    '',
    '## Relations',
    'Relation visibility is limited by this Linear key; inaccessible issues are not shown.',
  );
  if (related.length === 0) lines.push('(none visible to this key)');
  for (const relation of related.slice(0, SNAPSHOT_RELATIONS)) {
    lines.push(
      `- ${relation.heading}: ${relation.issue.identifier} — ${relation.issue.title} — ${relation.issue.state.name} (${relation.issue.state.type})`,
    );
    lines.push(`  Description: ${relation.issue.description ?? '(none)'}`);
  }
  if (
    related.length > SNAPSHOT_RELATIONS ||
    issue.inverseRelations.pageInfo.hasNextPage ||
    issue.relations.pageInfo.hasNextPage
  )
    lines.push(`[truncated: more than ${String(SNAPSHOT_RELATIONS)} relations]`);
  return lines.join('\n');
}

export function createLinearReadClient(send: typeof fetch, apiKey: string): LinearReadClient {
  /**
   * Each issue of `nodes` with all its inverse relations: the first five came with it, and the rest are read here.
   * With `cutAtLimit`, running out of requests ends the list at the last issue read whole (`cut`) instead of failing.
   */
  const withAllRelations = async (
    budget: RequestBudget,
    nodes: readonly z.infer<typeof ImportIssueNode>[],
    cutAtLimit = false,
  ): Promise<{ nodes: z.infer<typeof ImportIssueNode>[]; cut: boolean }> => {
    const complete: z.infer<typeof ImportIssueNode>[] = [];
    for (const node of nodes) {
      const relations = [...node.inverseRelations.nodes];
      let after = cursorOf(node.inverseRelations.pageInfo);
      while (after !== null) {
        let page: z.infer<typeof InverseRelationsData>;
        try {
          page = await request(
            budget,
            INVERSE_RELATIONS_QUERY,
            { id: node.id, after },
            InverseRelationsData,
          );
        } catch (error) {
          if (cutAtLimit && error instanceof LinearReadError && error.code === 'requests')
            return { nodes: complete, cut: true };
          throw error;
        }
        if (page.issue?.id !== node.id)
          throw new LinearReadError('identity', 'Linear returned a different issue.');
        relations.push(...page.issue.inverseRelations.nodes);
        after = cursorOf(page.issue.inverseRelations.pageInfo);
      }
      complete.push({
        ...node,
        inverseRelations: { nodes: relations, pageInfo: { hasNextPage: false, endCursor: null } },
      });
    }
    return { nodes: complete, cut: false };
  };

  const request = async <T>(
    budget: RequestBudget,
    query: string,
    variables: Readonly<Record<string, unknown>>,
    schema: z.ZodType<T>,
  ): Promise<T> => {
    budget.count += 1;
    if (budget.count > MAX_REQUESTS)
      throw new LinearReadError('requests', 'Linear read exceeded its request limit.');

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
      // The time ran out while the body was still arriving: a timeout, so a list cut off here keeps its pages.
      if (budget.signal.aborted)
        throw new LinearReadError('timeout', 'Linear did not answer in time.');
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

    openIssues: (limit) =>
      action(async (budget) => {
        const issues: LinearImportIssue[] = [];
        let after: string | null = null;
        let cutBy: LinearOpenIssues['cutBy'] = null;
        do {
          let page: z.infer<typeof ImportIssuesData>;
          try {
            page = await request(budget, OPEN_ISSUES_QUERY, { after }, ImportIssuesData);
            const whole = await withAllRelations(budget, page.issues.nodes, true);
            page = { issues: { ...page.issues, nodes: whole.nodes } };
            if (whole.cut) {
              // The extra relations used up the request limit: the issues read whole are the list, cut short.
              for (const node of page.issues.nodes) issues.push(importIssueOf(node));
              cutBy = 'count';
              break;
            }
          } catch (error) {
            // The time or the requests ran out, or Linear limited the rate, part way: the pages read so far are the
            // list, cut short.
            if (
              error instanceof LinearReadError &&
              (error.code === 'timeout' || error.code === 'quota' || error.code === 'requests') &&
              issues.length > 0
            ) {
              cutBy = error.code === 'quota' ? 'rate' : error.code === 'timeout' ? 'time' : 'count';
              break;
            }
            throw error;
          }
          for (const node of page.issues.nodes) issues.push(importIssueOf(node));
          after = cursorOf(page.issues.pageInfo);
          if (after !== null && issues.length >= limit) {
            cutBy = 'count';
            after = null;
          }
        } while (after !== null);
        uniqueById(issues);
        issues.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
        if (issues.length > limit) cutBy ??= 'count';
        return { issues: issues.slice(0, limit), truncated: cutBy !== null, cutBy };
      }, LIST_TIMEOUT_MS),

    importIssues: (ids) =>
      action(async (budget) => {
        const requested = [...new Set(ids)];
        const issues: LinearImportIssue[] = [];
        for (let offset = 0; offset < requested.length; offset += IMPORT_PAGE_SIZE) {
          const batch = requested.slice(offset, offset + IMPORT_PAGE_SIZE);
          const allowed = new Set(batch);
          let after: string | null = null;
          do {
            const page = await request(
              budget,
              IMPORT_ISSUES_QUERY,
              { ids: batch, after },
              ImportIssuesData,
            );
            for (const node of page.issues.nodes)
              if (!allowed.has(node.id))
                throw new LinearReadError('identity', 'Linear returned an unrequested issue.');
            for (const node of (await withAllRelations(budget, page.issues.nodes)).nodes)
              issues.push(importIssueOf(node));
            after = cursorOf(page.issues.pageInfo);
          } while (after !== null);
        }
        uniqueById(issues);
        return issues;
      }, LIST_TIMEOUT_MS),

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
              if (statePage.team === null)
                throw new LinearReadError(
                  'incomplete',
                  'The Linear team is unavailable to this key.',
                );
              if (statePage.team.id !== team.id)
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
        if (issueData.issue === null)
          throw new LinearReadError(
            'incomplete',
            'The linked Linear issue is unavailable to this key.',
          );
        if (issueData.issue.id !== issueId)
          throw new LinearReadError('identity', 'Linear returned a different issue.');
        if (issueData.issue.team.organization.id !== workspaceId)
          throw new LinearReadError('identity', 'Linear returned a different workspace.');
        return { kind: 'read', text: snapshotText(issueData.issue) };
      }),
  };
}

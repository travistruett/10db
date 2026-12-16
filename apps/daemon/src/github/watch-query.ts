/**
 * The one GraphQL query a repository's followed pull requests are read with: its text, and what its
 * answer says about each of them. One query costs about a point whatever it holds, where reading each
 * pull request on its own cost three calls.
 */
import { z } from 'zod';

/** How many pull requests one query asks about, well inside GitHub's node limit. */
export const WATCH_PAGE = 25;
/** The checks of a head one query reads; a pull request with more is read on its own. */
const CONTEXTS = 100;

const aliasOf = (number: number): string => `p${String(number)}`;

function pullRequestFields(number: number): string {
  const required = `isRequired(pullRequestNumber: ${String(number)})`;
  return `url state headRefOid mergedAt mergeCommit { oid } mergeable mergeStateStatus reviewDecision isDraft baseRefName
    autoMergeRequest { enabledAt } isInMergeQueue
    commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: ${String(CONTEXTS)}) {
      pageInfo { hasNextPage }
      nodes {
        __typename
        ... on CheckRun { name status conclusion startedAt completedAt detailsUrl ${required}
          checkSuite { workflowRun { id event workflow { id name } } } }
        ... on StatusContext { context state targetUrl description createdAt ${required} }
      }
    } } } } }`;
}

const compareAliasOf = (number: number): string => `c${String(number)}`;

/** Which branches a pull request's head is compared with: its base's tip and its own branch. */
export interface WatchedCompare {
  readonly base: string;
  readonly head: string;
}

/**
 * The query for these pull requests of `$owner/$name`, one alias each. A pull request with a
 * `compares` entry also asks how far its branch is behind its base, in the same query.
 */
export function watchQuery(
  numbers: readonly number[],
  compares: ReadonlyMap<number, WatchedCompare> = new Map(),
): string {
  const pulls = numbers
    .map((n) => {
      const pull = `${aliasOf(n)}: pullRequest(number: ${String(n)}) { ${pullRequestFields(n)} }`;
      const compare = compares.get(n);
      if (compare === undefined) return pull;
      // A JSON string is a GraphQL string.
      const base = JSON.stringify(`refs/heads/${compare.base}`);
      const head = JSON.stringify(compare.head);
      return `${pull} ${compareAliasOf(n)}: ref(qualifiedName: ${base}) { compare(headRef: ${head}) { behindBy headTarget { oid } } }`;
    })
    .join(' ');
  return `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${pulls} } }`;
}

const Answer = z.object({
  data: z.object({ repository: z.record(z.string(), z.unknown()).nullable() }).nullish(),
  errors: z
    .array(
      z.object({
        type: z.string().optional(),
        message: z.string(),
        path: z.array(z.union([z.string(), z.number()])).optional(),
        extensions: z.object({ code: z.string().optional() }).optional(),
      }),
    )
    .optional(),
});

const NOT_FOUND = 'NOT_FOUND';

export type WatchedNode =
  | { readonly kind: 'found'; readonly node: unknown; readonly compare: unknown }
  /** GitHub has no such pull request for this account. */
  | { readonly kind: 'gone' }
  | { readonly kind: 'failed'; readonly message: string };

export type WatchAnswer =
  | { readonly kind: 'answered'; readonly pulls: ReadonlyMap<number, WatchedNode> }
  /** GitHub refused the query itself, as a host without one of its fields does. */
  | { readonly kind: 'refused'; readonly message: string };

/**
 * What `gh api graphql` printed for `watchQuery(numbers)`, which it prints whether or not GitHub
 * reported errors beside the data. Null when it is no answer to the query at all (signed out, no
 * network, a spent limit), which is the whole call's failure.
 */
export function watchAnswer(stdout: string, numbers: readonly number[]): WatchAnswer | null {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return null;
  }
  const parsed = Answer.safeParse(raw);
  if (!parsed.success) return null;
  const { data, errors = [] } = parsed.data;
  if (data === undefined || data === null) {
    const refusal = errors.find((error) => error.extensions?.code !== undefined);
    return refusal === undefined ? null : { kind: 'refused', message: refusal.message };
  }
  const pulls = new Map<number, WatchedNode>();
  if (data.repository === null) {
    // The repository is gone, or closed to this account: so is each of its pull requests.
    if (!errors.some((error) => error.type === NOT_FOUND)) return null;
    for (const number of numbers) pulls.set(number, { kind: 'gone' });
    return { kind: 'answered', pulls };
  }
  for (const number of numbers) {
    const alias = aliasOf(number);
    const node = data.repository[alias];
    const error = errors.find((e) => e.path?.[1] === alias);
    if (error?.type === NOT_FOUND && node === null) pulls.set(number, { kind: 'gone' });
    else if (error !== undefined || node === null || node === undefined)
      pulls.set(number, {
        kind: 'failed',
        message: error?.message ?? 'GitHub left the pull request out of its answer',
      });
    else
      pulls.set(number, { kind: 'found', node, compare: data.repository[compareAliasOf(number)] });
  }
  return { kind: 'answered', pulls };
}

const Contexts = z.object({
  pageInfo: z.object({ hasNextPage: z.boolean() }),
  nodes: z.array(z.looseObject({ __typename: z.string() })),
});
const Node = z.looseObject({
  isInMergeQueue: z.boolean(),
  headRefOid: z.string().nullish(),
  baseRefName: z.string().nullish(),
  commits: z.object({
    nodes: z.array(
      z.object({
        commit: z.object({
          statusCheckRollup: z.object({ contexts: Contexts }).nullable(),
        }),
      }),
    ),
  }),
});

const CheckRunContext = z.object({
  name: z.string(),
  status: z.string(),
  conclusion: z.string().nullish(),
  startedAt: z.string().nullish(),
  completedAt: z.string().nullish(),
  detailsUrl: z.string().nullish(),
  isRequired: z.boolean(),
  checkSuite: z
    .object({
      workflowRun: z
        .object({
          event: z.string().nullish(),
          workflow: z.object({ name: z.string() }).nullish(),
        })
        .nullish(),
    })
    .nullish(),
});
const CommitStatusContext = z.object({
  context: z.string(),
  state: z.string(),
  targetUrl: z.string().nullish(),
  description: z.string().nullish(),
  isRequired: z.boolean(),
});

/** One required check as `gh pr checks --required --json` lists it. */
export interface RequiredCheck {
  readonly name: string;
  readonly bucket: 'pass' | 'skipping' | 'fail' | 'cancel' | 'pending';
  readonly link: string | null;
  readonly description: string | null;
  /** When it ran. A commit status has neither. */
  readonly startedAt?: string | null;
  readonly completedAt?: string | null;
}

/** gh's bucket for a check's conclusion, status or state. */
function bucketOf(state: string): RequiredCheck['bucket'] {
  switch (state) {
    case 'SUCCESS':
      return 'pass';
    case 'SKIPPED':
    case 'NEUTRAL':
      return 'skipping';
    case 'ERROR':
    case 'FAILURE':
    case 'TIMED_OUT':
    case 'ACTION_REQUIRED':
      return 'fail';
    case 'CANCELLED':
      return 'cancel';
    default:
      return 'pending';
  }
}

/**
 * The required checks of the head, listed as gh lists them: of the runs one workflow and event made
 * under a name, only the newest counts. Null when a check can't be read.
 */
function requiredOfContexts(
  nodes: readonly { readonly __typename: string }[],
): RequiredCheck[] | null {
  const found: { key: string; startedAt: number; required: boolean; check: RequiredCheck }[] = [];
  for (const node of nodes) {
    if (node.__typename === 'CheckRun') {
      const run = CheckRunContext.safeParse(node);
      if (!run.success) return null;
      const { name, status, conclusion, detailsUrl, startedAt, completedAt, checkSuite } = run.data;
      const workflow = checkSuite?.workflowRun;
      found.push({
        key: `run/${name}/${workflow?.workflow?.name ?? ''}/${workflow?.event ?? ''}`,
        startedAt: Date.parse(startedAt ?? '') || 0,
        required: run.data.isRequired,
        check: {
          name,
          bucket: bucketOf(status === 'COMPLETED' ? (conclusion ?? '') : status),
          link: detailsUrl ?? null,
          description: null,
          startedAt: startedAt ?? null,
          completedAt: completedAt ?? null,
        },
      });
    } else if (node.__typename === 'StatusContext') {
      const status = CommitStatusContext.safeParse(node);
      if (!status.success) return null;
      const { context, state, targetUrl, description } = status.data;
      found.push({
        key: `status/${context}`,
        startedAt: 0,
        required: status.data.isRequired,
        check: {
          name: context,
          bucket: bucketOf(state),
          link: targetUrl ?? null,
          description: description ?? null,
        },
      });
    }
  }
  const newest = new Map<string, (typeof found)[number]>();
  for (const entry of found.toSorted((a, b) => b.startedAt - a.startedAt))
    if (!newest.has(entry.key)) newest.set(entry.key, entry);
  return [...newest.values()].filter((entry) => entry.required).map((entry) => entry.check);
}

const CheckName = z.object({ name: z.string() });

/** A check run with all that says which check it ran: its workflow run, event and workflow. */
const IdentifiedCheckRun = z.object({
  name: z.string(),
  status: z.string(),
  conclusion: z.string().nullish(),
  startedAt: z.iso.datetime(),
  detailsUrl: z.string().min(1),
  isRequired: z.boolean(),
  checkSuite: z.object({
    workflowRun: z.object({
      id: z.string().min(1),
      event: z.string().min(1),
      workflow: z.object({ id: z.string().min(1) }),
    }),
  }),
});

/**
 * The canceled required runs that `requiredOfContexts` leaves out because a later run of the same
 * workflow, event and name passed, for a head GitHub still blocks. A run is named only on proof: its
 * run, workflow and event are known, a later run of the check passed, no other job of its run holds
 * the name, and no check of the name is unidentified. `required` is the list `requiredOfContexts`
 * made, whose pass of the name must stand.
 */
function hiddenCancellations(
  nodes: readonly { readonly __typename: string }[],
  required: readonly RequiredCheck[],
): RequiredCheck[] {
  const runs: z.output<typeof IdentifiedCheckRun>[] = [];
  /** Names of check runs without the identity that tells their runs apart. */
  const unclear = new Set<string>();
  for (const node of nodes) {
    if (node.__typename !== 'CheckRun') continue;
    const run = IdentifiedCheckRun.safeParse(node);
    if (run.success) runs.push(run.data);
    else unclear.add(CheckName.safeParse(node).data?.name ?? '');
  }
  const hidden: RequiredCheck[] = [];
  for (const run of runs) {
    if (run.status !== 'COMPLETED' || run.conclusion !== 'CANCELLED' || !run.isRequired) continue;
    if (unclear.has(run.name)) continue;
    const { id, workflow, event } = run.checkSuite.workflowRun;
    const others = runs.filter((other) => {
      const of = other.checkSuite.workflowRun;
      return (
        other !== run &&
        other.name === run.name &&
        of.workflow.id === workflow.id &&
        of.event === event
      );
    });
    // A job of the same run, as a matrix or an earlier attempt makes, is not a later run.
    if (others.some((o) => o.checkSuite.workflowRun.id === id || o.detailsUrl === run.detailsUrl))
      continue;
    const startedAt = Date.parse(run.startedAt);
    const later = others.filter((o) => Date.parse(o.startedAt) >= startedAt);
    const newestAt = Math.max(...later.map((o) => Date.parse(o.startedAt)));
    const newest = later.filter((o) => Date.parse(o.startedAt) === newestAt);
    const [pass] = newest;
    if (
      newest.length !== 1 ||
      pass === undefined ||
      newestAt === startedAt ||
      pass.status !== 'COMPLETED' ||
      pass.conclusion !== 'SUCCESS' ||
      !required.some((check) => check.name === run.name && check.bucket === 'pass')
    )
      continue;
    hidden.push({
      name: run.name,
      bucket: 'cancel',
      link: run.detailsUrl,
      description: null,
      startedAt: run.startedAt,
      completedAt: null,
    });
  }
  return hidden;
}

/** The compare alias's answer: how far behind its base the branch is, and the commit that was compared. */
const CompareView = z
  .object({
    compare: z
      .object({ behindBy: z.int(), headTarget: z.object({ oid: z.string() }).nullish() })
      .nullable(),
  })
  .nullable();

export interface WatchedFields {
  /** The pull request as `gh pr view --json` prints it, for the same reader. */
  readonly view: unknown;
  /** The head's checks as the query answered them, in the order of the view's rollup. */
  readonly nodes: readonly unknown[];
  readonly required: RequiredCheck[] | null;
  /**
   * The canceled required runs `required` leaves out for a later pass of the same check. Only a
   * pull request GitHub confirms blocked has them added to its required checks.
   */
  readonly hiddenCancelled: readonly RequiredCheck[];
  readonly inMergeQueue: boolean;
  /**
   * How many commits the base has that the head lacks; null when it can't be said: no compare was
   * asked, the branch is gone, or the branch compared isn't the pull request's head or isn't against its base.
   */
  readonly behindBy: number | null;
}

/**
 * A found node's fields, or `too_many` when its head has more checks than one query reads. Null for
 * a node 10db can't read.
 */
export function watchedFields(
  node: unknown,
  compared: { readonly base: string; readonly answer: unknown } | null = null,
): WatchedFields | 'too_many' | null {
  const parsed = Node.safeParse(node);
  if (!parsed.success) return null;
  const { commits, isInMergeQueue, ...view } = parsed.data;
  const compare = compared === null ? null : CompareView.safeParse(compared.answer);
  const behindBy =
    compared !== null &&
    compare?.success === true &&
    compare.data?.compare != null &&
    compare.data.compare.headTarget?.oid === parsed.data.headRefOid &&
    parsed.data.baseRefName === compared.base
      ? compare.data.compare.behindBy
      : null;
  const contexts = commits.nodes[0]?.commit.statusCheckRollup?.contexts;
  if (contexts?.pageInfo.hasNextPage === true) return 'too_many';
  const nodes = contexts?.nodes ?? [];
  const required = requiredOfContexts(nodes);
  return {
    view: {
      ...view,
      // `gh pr view` calls a commit status's time `startedAt`.
      statusCheckRollup: nodes.map((entry) =>
        entry.__typename === 'StatusContext' ? { ...entry, startedAt: entry['createdAt'] } : entry,
      ),
    },
    nodes,
    required,
    hiddenCancelled: required === null ? [] : hiddenCancellations(nodes, required),
    inMergeQueue: isInMergeQueue,
    behindBy,
  };
}

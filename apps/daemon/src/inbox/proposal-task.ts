import { z } from 'zod';
import {
  BuilderOwns,
  clipText,
  ConflictError,
  FollowUpHarm,
  InvalidError,
  PROPOSAL_ACCEPT_EFFECTS,
  ProposalAnswer,
  ProposalKind,
  Rigor,
  StepRole,
  StepStatus,
  TaskFiledBy,
  TaskId,
  WorkstreamId,
  isTerminal,
  kindsOfTask,
  withKindsNamed,
  type CardBrief,
  type InboxItemDto,
  type InboxOption,
  type KindDto,
  type ProposalId,
  type TaskDto,
  type TaskKind,
} from '@10db/contracts';
import {
  areasForProposal,
  findOpenTaskByFirstLine,
  getProject,
  getProposal,
  getTask,
  getWorkstreamRow,
  listKinds,
  patchWorkstream,
  insertTaskFromProposal,
  proposalSourceTask,
  resolveProposal,
  type WorkstreamRow,
  type WriteContext,
} from '@10db/db';
import { proposePlacement } from '../placement';

/** The kinds a proposal can ask a card for: those that ask for one, by key. */
type KnownKind = Pick<KindDto, 'key' | 'toInbox'> & { readonly label?: string | undefined };

/**
 * The words of a proposal that name a risk when the lane left the kind off, by the key of the kind they
 * stand for. Whole words only, so "author" is not "auth"; a miss costs a card nobody needed, and a hit on a
 * harmless word does too, but a risk filed without a card costs more. A kind the builder made has no words.
 */
const RISK_WORDS: Readonly<Record<string, RegExp>> = {
  security: /\b(security|vulnerab\w*|credentials?|secrets?)\b/i,
  auth: /\b(auth|authn|authz|authenticat\w*|authoriz\w*|authoris\w*|oauth|passwords?)\b/i,
  migration: /\bmigrat\w*\b/i,
  dependency: /\b(dependenc\w*|lockfile|package\.json|pnpm-lock\S*)\b/i,
};

/** What each seeded risk kind does, as the end of a sentence that starts with "it". */
const RISK_EFFECT: Readonly<Record<string, string>> = {
  security: 'changes what is exposed or trusted',
  auth: 'changes who can sign in or read account data',
  migration: "changes stored data in a way that can't simply be undone",
  dependency: 'adds or changes code this project depends on',
};

/**
 * One sentence for the risk kinds a proposal carries: the seeded ones by consequence, a builder-made one by
 * its name. A kind the lane declared is stated as fact. A risk only its text's words named is not: the
 * words can sit in work that touches none of it (a read grant that mentions a migration), so it says what
 * the risk would be if the words are right.
 */
function riskSentence(
  keys: readonly string[],
  known: readonly KnownKind[],
  declared: boolean,
): string {
  return [...new Set(keys)]
    .map((key) => {
      const effect = RISK_EFFECT[key];
      if (effect === undefined)
        return `It touches work you marked ${known.find((k) => k.key === key)?.label ?? key}.`;
      return declared ? `It ${effect}.` : `Its text mentions ${key}; if it is, it ${effect}.`;
    })
    .join(' ');
}

/** The first line of a task 10db filed as a prerequisite: it names the task and the lane's task it is for. */
function prerequisiteFirstLine(
  title: string,
  lane: { readonly title: string; readonly id: TaskId } | null,
): string {
  return `Filed by 10db without an Inbox card: "${title}" is a prerequisite of ${lane ? `the task "${lane.title}" (${lane.id})` : 'a lane’s task'}.`;
}

const PREREQUISITE_FIRST_LINE =
  /^Filed by 10db without an Inbox card: ".*" is a prerequisite of the task ".*" \(([^()\s]+)\)\.$/;

/** The task `task` was auto-filed as a prerequisite of, read from its first line; null for any other task. */
export function autoFiledPrerequisiteOf(task: Pick<TaskDto, 'description'>): TaskId | null {
  const match = PREREQUISITE_FIRST_LINE.exec(task.description.split('\n', 1)[0] ?? '');
  const id = TaskId.safeParse(match?.[1]);
  return id.success ? id.data : null;
}

/**
 * How deep each auto-filed prerequisite in `tasks` sits in its chain: 1 when its parent was filed any other
 * way (or is not in `tasks`), one more than its parent otherwise. A loop counts each task once.
 */
export function prerequisiteDepths(
  tasks: readonly Pick<TaskDto, 'id' | 'description'>[],
): Map<TaskId, number> {
  const parentOf = new Map<TaskId, TaskId>();
  for (const task of tasks) {
    const parent = autoFiledPrerequisiteOf(task);
    if (parent !== null) parentOf.set(task.id, parent);
  }
  const depths = new Map<TaskId, number>();
  for (const id of parentOf.keys()) {
    const seen = new Set<TaskId>([id]);
    let depth = 1;
    let parent = parentOf.get(id);
    while (parent !== undefined && !seen.has(parent) && parentOf.has(parent)) {
      seen.add(parent);
      depth += 1;
      parent = parentOf.get(parent);
    }
    depths.set(id, depth);
  }
  return depths;
}

/**
 * Files a pending new-task proposal to the Icebox without a card and marks it accepted, in the
 * caller's write. The task's description opens with a line, shown in the task drawer, saying 10db filed
 * it and which task's lane proposed it. A prerequisite is filed once: proposed again while the first is
 * open, it is that task (`again`), and nothing new is filed.
 */
export function fileProposalByItself(
  ctx: WriteContext,
  proposalId: ProposalId,
  kinds: readonly TaskKind[] = [],
  prerequisite = false,
  /** Whether the builder asked for it, which makes the task theirs. */
  builderAsked = false,
): { readonly task: TaskDto; readonly again: boolean } {
  const proposal = getProposal(ctx.tx, proposalId);
  const lane = proposalSourceTask(ctx.tx, proposalId);
  const fields = taskFieldsFromProposal(proposal);
  const project = getProject(ctx.tx, proposal.projectId);
  const origin = lane
    ? `proposed by the lane working on the task "${lane.title}" (${lane.id})`
    : 'proposed by a lane';
  // A prerequisite's first line names it and the task it is for, so a lane that proposes it again files nothing.
  const first = prerequisite
    ? prerequisiteFirstLine(fields.title, lane)
    : `Filed by 10db without an Inbox card, ${origin}. It is small and none of its kinds needs a card.`;
  if (prerequisite) {
    const filed = findOpenTaskByFirstLine(ctx.tx, proposal.projectId, first);
    if (filed !== null) {
      resolveProposal(ctx, proposalId, {
        status: 'accepted',
        rationale: `Already filed by 10db as task ${filed}`,
      });
      return { task: getTask(ctx.tx, filed), again: true };
    }
  }
  const task = insertTaskFromProposal(
    ctx,
    {
      proposalId,
      projectId: proposal.projectId,
      title: fields.title,
      description: `${first}\n\n${fields.description}`,
      parkInIcebox: true,
      kinds,
      // A prerequisite is a lane's need, sometimes picked by the builder, so 10db never retires one.
      ...(prerequisite || builderAsked ? {} : { filedBy: TaskFiledBy.Proposal }),
    },
    // The task is stored with the areas of the lane that raised it, so the rule sees those.
    proposePlacement(project, {
      areas: areasForProposal(ctx.tx, proposalId, project),
      kinds: kindsOfTask(kinds, listKinds(ctx.tx)),
    }),
  );
  resolveProposal(ctx, proposalId, {
    status: 'accepted',
    rationale: prerequisite
      ? 'Filed by 10db: a prerequisite of its task'
      : 'Filed by 10db: small and no kind that needs a card',
  });
  return { task, again: false };
}

/**
 * Whether 10db files a lane's proposal itself, and why not when it does not. The reason is one sentence in
 * the builder's words, saying what makes the proposal theirs to decide (`proposalCardBody`). It is null for
 * a small proposal that names no harm: no task and no card, so it reaches nobody.
 */
export type ProposalFiling =
  | { readonly file: true }
  | { readonly file: false; readonly reason: string | null };

/** What a lane reads when 10db files nothing for a problem that names no harm, and where it goes instead. */
export const NO_HARM_NOTE =
  "10db filed nothing: only something broken that a person would notice, lost work or data, a security hole, or spending past a limit becomes a task of its own. Name it in one line of your final message (a review, plan review or QA step: in its findings, with blocking false). Don't file or propose it again.";

/** The line on a card saying why it reached the Inbox. */
export function raisedAsCardLine(reason: string): string {
  return `Raised as a card because ${reason}.`;
}

/**
 * The card's body: the proposal's own text (what it adds), what the lane says it costs when it said, then
 * one line saying why the builder is the one asked. A lane that gave no cost adds no line about it. The
 * reason is a sentence.
 */
export function proposalCardBody(body: string, reason: string, costs?: string): string {
  const cost = costs === undefined ? [] : [`What it costs: ${costs}`];
  return [body, ...cost, `Why you are asked: ${reason}`].join('\n\n');
}

/**
 * The answers of a proposal card that is not a new task's. The stored values stay `accept` and `reject`, which
 * the daemon acts on; the buttons read `PROPOSAL_ACCEPT_LABELS`, and each option's line says what it does.
 */
export function proposalOptions(kind: ProposalKind): InboxOption[] {
  return [
    { label: ProposalAnswer.Accept, description: PROPOSAL_ACCEPT_EFFECTS[kind] },
    { label: ProposalAnswer.Reject, description: 'Leaves everything as it is' },
  ];
}

/** What a proposal's card opens with: an agent proposed a change, and nothing happens until the builder answers. */
export function proposalBrief(input: {
  readonly title: string;
  /** The sentence saying why the builder is the one asked (`proposalCardBody`). */
  readonly reason: string;
}): CardBrief {
  return {
    happened: clipText(`An agent proposed: ${input.title}`, 200),
    yours: clipText(input.reason, 300),
    did: ['Changed nothing: the proposal waits on your answer.'],
    ifLeft: 'Stays here. Nothing changes until you answer.',
  };
}

/** Why a card that asks for files reached the Inbox: only the builder has them. */
export const NEEDS_FILES_REASON =
  'The lane asks for files only you have. Attach them and every session on its task reads them.';

/**
 * The answers on a new-task proposal's card; an older card holds `accept` and `reject`. A card that asks
 * for files also holds Attach Files (`PROPOSAL_ATTACH_FILES`), which files no task.
 */
export const ProposalChoice = { CreateTask: 'Create Task', NotNow: 'Not Now' } as const;
export type ProposalChoice = (typeof ProposalChoice)[keyof typeof ProposalChoice];

/** Whether an answer to a proposal card says yes, in the words of either generation of card. */
export function isProposalYes(choice: string | undefined): boolean {
  return choice === ProposalChoice.CreateTask || choice === 'accept';
}

/**
 * Which of the seven things only the builder owns a proposal's card is about. A risk the proposal names or
 * declares is a guardrail (a migration, a one-way door); anything else, such as size or a batch, is a call
 * on what to build.
 */
export function proposalOwns(proposal: {
  readonly title: string;
  readonly body: string;
  readonly kinds?: readonly string[] | undefined;
  readonly known: readonly KnownKind[];
}): BuilderOwns {
  const declared = askingForCard(proposal.kinds, proposal.known);
  // Only a lane's own word that it migrates data makes the card a one-way door; a risk word in the text
  // alone is a guardrail the builder looks at.
  if (declared.includes('migration')) return BuilderOwns.OneWayDoor;
  const keys = [...declared, ...undeclaredRisksNamed(proposal)];
  return keys.length > 0 ? BuilderOwns.Guardrails : BuilderOwns.ProductAndTaste;
}

const KeyList = z.array(z.string().min(1));

/**
 * The kinds a lane declared, kept on the proposal's card so accepting it files a task that has them. The
 * card holds their keys; a card made before kinds holds the risk words the lane declared, which are the
 * keys of the kinds seeded in their place. A key no kind has is dropped, since a task can't name it.
 */
export function declaredKinds(
  detail: Readonly<Record<string, unknown>> | null,
  known: readonly { readonly key: string }[],
): TaskKind[] {
  const keys = [detail?.['kinds'], detail?.['riskTags']].flatMap((held) => {
    const parsed = KeyList.safeParse(held);
    return parsed.success ? parsed.data : [];
  });
  return withKindsNamed([], keys, known, 'agent');
}

/** The declared keys that name a kind asking for a card, each once, in the order declared. */
function askingForCard(declared: readonly string[] | undefined, known: readonly KnownKind[]) {
  const asking = new Set(known.filter((k) => k.toInbox).map((k) => k.key));
  return [...new Set(declared ?? [])].filter((key) => asking.has(key));
}

/**
 * Decides whether a lane's proposal is filed to the Icebox without a card. Only a new-task proposal
 * can be. A prerequisite always is; any other only when the project's limit is above zero, it is no longer than the limit (title and
 * body in characters), it declares no kind that asks for a card, its text names none, it does not ask to join a
 * running batch, and it names a harm or the builder asked for it. One that fails only the harm rule is dropped: it is too small to ask a
 * person about and not broken enough to file. Anything else raises the card a person answers. When the proposal
 * declares kinds that ask for a card, the reason names all of them, then any other rule that also raised the card.
 */
export function proposalFiling(proposal: {
  readonly kind: ProposalKind;
  readonly title: string;
  readonly body: string;
  /** The keys of the kinds the lane declared. */
  readonly kinds?: readonly string[] | undefined;
  /** The builder's kinds: which of them ask for a card decides this. */
  readonly known: readonly KnownKind[];
  readonly joinsRunningBatch?: boolean | undefined;
  readonly limit: number;
  /** Set when the step the lane is in has already filed as many tasks as a step may. */
  readonly stepCapReached?: boolean | undefined;
  /**
   * Set when the lane says its task can't meet its criteria without this work, inside its goal. A new
   * task that is a prerequisite is always filed: a card would stop an unattended task, and what its kinds
   * guard, the filed task's rigor and review guard.
   */
  readonly prerequisite?: boolean | undefined;
  /** The harm the lane says the work ends; none when it named none. */
  readonly harm?: FollowUpHarm | undefined;
  /** Whether the builder asked for it: it then needs no harm. */
  readonly builderAsked?: boolean | undefined;
}): ProposalFiling {
  if (proposal.prerequisite === true && proposal.kind === ProposalKind.NewTask)
    return { file: true };
  const asking = askingForCard(proposal.kinds, proposal.known);
  const carries = asking.length === 0 ? null : riskSentence(asking, proposal.known, true);
  const structural = structuralReason(proposal);
  // A risk the lane declared is stated once, in the clause naming the kinds; this one names only the
  // risks its text mentions that it did not declare.
  const namedKeys = undeclaredRisksNamed(proposal);
  const named = namedKeys.length === 0 ? null : riskSentence(namedKeys, proposal.known, false);
  // Over the limit only counts when nothing else already sends the proposal to a person.
  const size =
    structural === null &&
    named === null &&
    proposal.title.length + proposal.body.length > proposal.limit
      ? 'It is bigger than 10db files on its own.'
      : null;
  // A declared kind is what the builder most needs to see, so the card names every one of them first,
  // whichever other rule also raised it.
  const clauses = [carries, structural, named, size].filter((c): c is string => c !== null);
  const earned =
    proposal.builderAsked === true || (proposal.harm ?? FollowUpHarm.None) !== FollowUpHarm.None;
  if (clauses.length === 0 && !earned) return { file: false, reason: null };
  // The step cap is the last rule: it only names a proposal that would otherwise have been filed, so
  // a risk, a size or a batch request is never hidden behind it.
  if (clauses.length === 0 && proposal.stepCapReached === true)
    return { file: false, reason: STEP_CAP_REASON };
  return clauses.length === 0 ? { file: true } : { file: false, reason: clauses.join(' ') };
}

/** What 10db does with a planner's ask for its plan to be reviewed. */
export type PlanReviewRoute =
  | { readonly kind: 'step' }
  | { readonly kind: 'already' }
  | { readonly kind: 'card'; readonly reason: string };

/**
 * Routes a `plan_review` proposal (spec 2026-11-27 §3, "Agent's proposal"). Core work (Careful or Critical)
 * asked from its Plan step gets a Plan Review step after the plan, with no card; one that already has a Plan
 * Review ahead needs nothing. Any other ask is a person's, as is every one while the builder asked to decide
 * them (`asking`).
 */
export function planReviewRoute(input: {
  readonly rigor: Rigor;
  readonly current: StepRole;
  readonly reviewAhead: boolean;
  readonly asking: boolean;
}): PlanReviewRoute {
  if (input.asking) return { kind: 'card', reason: 'You asked to decide these yourself.' };
  if (input.rigor !== Rigor.Careful && input.rigor !== Rigor.Critical)
    return {
      kind: 'card',
      reason: 'This task is not Core work, so you decide whether its plan is reviewed.',
    };
  if (input.current !== StepRole.Plan)
    return {
      kind: 'card',
      reason: 'It came after planning ended, so no review step can follow the plan.',
    };
  return input.reviewAhead ? { kind: 'already' } : { kind: 'step' };
}

/** The detail key of a `plan_review` card that names the workstream whose planner asked. */
export const PLAN_REVIEW_WORKSTREAM_DETAIL = 'planReviewWorkstreamId';

/** Marks the workstream's current Plan step so the runner adds a Plan Review after it when it ends. */
export function askPlanReview(ctx: WriteContext, ws: WorkstreamRow): void {
  patchWorkstream(ctx, ws.id, null, {
    steps: ws.steps.map((s, i) =>
      i === ws.stepIndex ? { ...s, planReviewAsked: true as const } : s,
    ),
  });
}

/**
 * The builder accepted a `plan_review` card: the Plan Review is added as the automatic route adds it, which
 * works only while the lane is still on the Plan step that asked. After that the plan is written and its
 * next step chosen, so the answer is refused and says so, rather than recording a yes that does nothing.
 */
export function acceptPlanReview(ctx: WriteContext, detail: InboxItemDto['detail']): void {
  const id = WorkstreamId.safeParse(detail?.[PLAN_REVIEW_WORKSTREAM_DETAIL]);
  const ws = id.success ? getWorkstreamRow(ctx.tx, id.data) : undefined;
  const step = ws?.steps[ws.stepIndex];
  if (
    ws === undefined ||
    isTerminal(ws.state) ||
    step?.role !== StepRole.Plan ||
    step.status === StepStatus.Done
  )
    throw new ConflictError(
      "The plan step has ended, so a Plan Review can't be added to it now. Reject this card instead.",
    );
  askPlanReview(ctx, ws);
}

const STEP_CAP_REASON =
  'This task has already filed as many follow-ups as one step may, so you decide the rest.';

/** The clause naming every declared kind that asks for a card; null when none does. */
export function carriesKinds(
  declared: readonly string[] | undefined,
  known: readonly KnownKind[],
): string | null {
  const asking = askingForCard(declared, known);
  if (asking.length === 0) return null;
  return `it carries the ${listWords(asking)} kind${asking.length === 1 ? '' : 's'}`;
}

/** The first kind, limit or batch rule that keeps a proposal from being filed; null when none does. */
function structuralReason(proposal: {
  readonly kind: ProposalKind;
  readonly joinsRunningBatch?: boolean | undefined;
  readonly limit: number;
}): string | null {
  if (proposal.kind === ProposalKind.ChangeTask) return 'It changes a task already planned.';
  if (proposal.kind === ProposalKind.Note) return 'It adds a note to a task already planned.';
  if (proposal.kind !== ProposalKind.NewTask) return 'It is not a new task, so you decide it.';
  if (proposal.limit <= 0) return 'You turned off 10db filing small proposals on its own.';
  if (proposal.joinsRunningBatch === true)
    return 'It asks to join a batch that is already running.';
  return null;
}

/**
 * The kinds a prerequisite is filed with: those its lane declared, and those its words name that the lane
 * left off. No card stops it, so its kinds are what raise its rigor and its review.
 */
export function prerequisiteKinds(proposal: {
  readonly title: string;
  readonly body: string;
  readonly kinds?: readonly string[] | undefined;
  readonly known: readonly KnownKind[];
}): TaskKind[] {
  const keys = [...(proposal.kinds ?? []), ...undeclaredRisksNamed(proposal)];
  return withKindsNamed([], [...new Set(keys)], proposal.known, 'agent');
}

/** The risks the proposal's text names, for kinds that ask for a card, that its lane did not declare, once each. */
function undeclaredRisksNamed(proposal: {
  readonly title: string;
  readonly body: string;
  readonly kinds?: readonly string[] | undefined;
  readonly known: readonly KnownKind[];
}): string[] {
  const declared = new Set(proposal.kinds);
  const asking = new Set(proposal.known.filter((k) => k.toInbox).map((k) => k.key));
  const text = `${proposal.title}
${proposal.body}`;
  return Object.entries(RISK_WORDS)
    .filter(([key, words]) => asking.has(key) && !declared.has(key) && words.test(text))
    .map(([key]) => key);
}

/** "a", "a and b", "a, b and c". */
function listWords(words: readonly string[]): string {
  const last = words.at(-1);
  if (last === undefined || words.length === 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${last}`;
}

/** The longest task title the contract accepts (the Title rule in @10db/contracts). */
const TITLE_MAX = 200;

interface TaskFields {
  readonly title: string;
  readonly description: string;
}

/**
 * The task an accepted proposal files. A task title is one line, so line breaks and control characters
 * become spaces. A title longer than the limit is cut, and its full text leads the description so the
 * cut loses nothing.
 */
export function taskFieldsFromProposal(proposal: {
  readonly title: string;
  readonly body: string;
}): TaskFields {
  const line = proposal.title.replace(/[\p{Cc}\s]+/gu, ' ').trim();
  if (line === '') throw new InvalidError('A proposal needs a title before it can become a task');
  if (line.length <= TITLE_MAX) return { title: line, description: proposal.body };
  return {
    title: line.slice(0, TITLE_MAX).trimEnd(),
    description: `${proposal.title.trim()}\n\n${proposal.body}`,
  };
}

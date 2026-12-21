import {
  CARD_CONSEQUENCE_DETAIL,
  CARD_WHY_DETAIL,
  AcceptanceDetail,
  BuilderOwns,
  CardBrief,
  cardType,
  CardType,
  CardDecider,
  decisionDetail,
  GUARDRAIL_DIFF_DETAIL,
  GuardrailDiffDetail,
  InboxKind,
  InboxOption,
  mintId,
  withBrief,
  PersonInput,
  ProjectId,
  QuestionCategory,
  Urgency,
} from '@10db/contracts';
import {
  createStore,
  getProject,
  insertInboxItem,
  insertPerson,
  insertTask,
  openDatabase,
  setAppSetting,
  type Json,
} from '@10db/db';
import { z } from 'zod';
import { PRODUCT_CALL_OPTIONS } from '../src/acceptance';
import {
  answerFromRecord,
  BY_ANSWER,
  CardTier,
  decidedByBuilder,
  flagCard,
  OutOfMovesKind,
  outOfMovesFields,
  stampFile,
  UnprovenWhy,
} from '../src/inbox';

/**
 * Seeds one open question card for the stakeholder-questions end-to-end check. A lane would raise it
 * through `ask_human`; the check is about routing it from the card, so the row is written straight into
 * the database file of a daemon that is idle. It may also sign in Slack workspaces (the `slack.workspaces`
 * setting, with no token) and add people with their contacts. With `acceptance` it writes an acceptance card
 * instead, as the acceptance check raises one, for the Inbox check. With `repeated` no open card is written: a new
 * task asks the question again. Usage: seed-question-card.ts <database> <json>
 */
const Seed = z.object({
  projectId: ProjectId,
  title: z.string().min(1),
  body: z.string(),
  /** The card's answers; an `unproven` card takes its own and a `productCall` card the daemon's. */
  options: z.array(InboxOption).default([]),
  /** The brief an acceptance card opens with, as the builders write it. */
  brief: CardBrief.nullable().default(null),
  workspaces: z.array(z.object({ teamId: z.string().min(1), teamName: z.string() })).default([]),
  people: z.array(PersonInput).default([]),
  acceptance: AcceptanceDetail.nullable().default(null),
  /** With `acceptance`: the card asks for the builder's product call, as the one raised at the gate does. */
  productCall: z.boolean().default(false),
  /** Writes the card of a landed run's unmet checks, with its own answers, instead of the rest. */
  unproven: z
    .object({ criteria: z.array(z.string().min(1)).min(1), attempts: z.number().int().positive() })
    .nullable()
    .default(null),
  /** A lane's write to a guardrail file, as the watcher raises its card: the file's stamp is read from disk here. */
  stray: z
    .object({ root: z.string().min(1), path: z.string().min(1), diff: GuardrailDiffDetail })
    .nullable()
    .default(null),
  /** A lane's call waiting on the builder, as the permission broker cards it; takes `brief`. */
  permission: z
    .object({
      toolName: z.string().min(1),
      summary: z.string().min(1),
      /** What the agent says it is for and what 10db says allowing means: the rows a session's read request carries. */
      why: z.string().optional(),
      consequence: z.string().optional(),
    })
    .nullable()
    .default(null),
  /** A new task's run asks this question again, through the rule that answers a repeat from the record. */
  repeated: z.boolean().default(false),
});

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-question-card.ts <database> <json>');
const parsed = Seed.parse(JSON.parse(json));
// A product call carries the answers the daemon writes for one, so the check reads the real card.
const seed = {
  ...parsed,
  options: parsed.productCall ? [...PRODUCT_CALL_OPTIONS] : parsed.options,
};
const store = createStore(openDatabase(databasePath));
const strayDetail = (stray: NonNullable<typeof seed.stray>): Record<string, Json> => ({
  ...cardType(CardType.GuardrailStray),
  path: stray.path,
  root: stray.root,
  sha256: String(stampFile(stray.root, stray.path)),
  foldKey: `stray-write:${seed.projectId}:${stray.path}`,
  [GUARDRAIL_DIFF_DETAIL]: stray.diff,
});
const briefed = (detail: Record<string, Json>): Record<string, Json> =>
  seed.brief === null ? detail : withBrief(detail, seed.brief, seed.options);
const acceptanceDetail = (acceptance: AcceptanceDetail) => {
  // A product-call card is declared the builder's, as `raiseProductCallCard` stores it.
  const declared = {
    ...acceptance,
    ...(seed.productCall
      ? decisionDetail({ decider: CardDecider.Builder, owns: BuilderOwns.ProductAndTaste })
      : {}),
  };
  return briefed(declared);
};
/** The seeded card's kind and detail, by which of the special cards it is; a plain question by default. */
const cardOf = (): { kind: InboxKind; detail: Record<string, Json> | null } => {
  if (seed.stray !== null) return { kind: InboxKind.Flag, detail: strayDetail(seed.stray) };
  if (seed.permission !== null)
    return {
      kind: InboxKind.Permission,
      detail: briefed({
        toolName: seed.permission.toolName,
        summary: seed.permission.summary,
        ...(seed.permission.why === undefined ? {} : { [CARD_WHY_DETAIL]: seed.permission.why }),
        ...(seed.permission.consequence === undefined
          ? {}
          : { [CARD_CONSEQUENCE_DETAIL]: seed.permission.consequence }),
      }),
    };
  if (seed.acceptance !== null)
    return { kind: InboxKind.Acceptance, detail: acceptanceDetail(seed.acceptance) };
  return { kind: InboxKind.Question, detail: null };
};
const { unproven } = seed;
if (seed.repeated) {
  // A run's `ask_human` of a question the builder has answered. The run is only named on the card.
  const answered = store.write((ctx) => {
    const task = insertTask(ctx, seed.projectId, {
      title: `Ask again: ${seed.title}`,
      acceptanceCriteria: ['an answer'],
      areas: [getProject(ctx.tx, seed.projectId).areas[0]?.name ?? 'repo'],
    });
    return answerFromRecord(ctx, {
      projectId: seed.projectId,
      taskId: task.id,
      workstreamId: mintId('Workstream'),
      sessionId: null,
      category: QuestionCategory.Product,
      title: seed.title,
      topic: null,
      options: seed.options,
      urgency: Urgency.Normal,
      context: [seed.body],
      oneWayDoor: false,
      prerequisite: false,
    });
  }).value;
  if (answered === null) throw new Error('no record answered the repeated question');
} else if (unproven !== null) {
  // The card of a landed run's checks that fix tasks could not prove, as `raiseUnprovenOutOfMoves` raises it. It
  // names no run, so its answers act on nothing.
  const { options, detail, brief } = outOfMovesFields({
    kind: OutOfMovesKind.Unproven,
    more: 1,
    batchId: null,
    workstreamId: null,
    unproven: { why: UnprovenWhy.RoundsSpent, attempts: unproven.attempts },
  });
  const attempts = String(unproven.attempts);
  store.write((ctx) =>
    flagCard(ctx, {
      projectId: seed.projectId,
      workstreamId: null,
      tier: CardTier.Ask,
      urgency: Urgency.High,
      closesWhen: BY_ANSWER,
      decision: decidedByBuilder(BuilderOwns.OutOfMoves),
      title: seed.title,
      brief,
      body: [
        `The change is landed. 10db filed fix tasks for these checks, and they are still unproven after ${attempts} attempts:`,
        ...unproven.criteria.map((c) => `- ${c}`),
      ].join('\n'),
      options,
      detail,
      foldKey: `e2e-unproven:${seed.title}`,
    }),
  );
} else {
  if (seed.options.length === 0) throw new Error('a seeded card needs options');
  store.write((ctx) =>
    insertInboxItem(ctx, {
      projectId: seed.projectId,
      ...cardOf(),
      title: seed.title,
      body: seed.body,
      options: seed.options,
      recommendation: null,
      category: QuestionCategory.Product,
      urgency: Urgency.Normal,
      foldKey: null,
      targets: [],
    }),
  );
}
if (seed.workspaces.length > 0)
  store.write((ctx) => {
    setAppSetting(ctx, 'slack.workspaces', seed.workspaces);
  });
for (const person of seed.people) store.write((ctx) => insertPerson(ctx, person));
